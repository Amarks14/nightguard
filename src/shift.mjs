import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { execSync } from 'node:child_process';
import { runAgent, agent } from '@future-agi/omega-core/framework';
import { scanTargetRepo } from './scanner.mjs';
import { runTirionWorker } from './tirion-worker.mjs';
import { verifyPatch, checkSonarQualityGate } from './gatekeeper.mjs';
import { writeMorningReports } from './report.mjs';

// Load local .env safely using Node built-in
try {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile();
  }
} catch {
  // .env file is optional
}

const DEFAULT_MODEL = process.env.NIGHTGUARD_MODEL || 'gemini-3.8-flash';
const MAX_LLM_CALLS = Number.parseInt(process.env.MAX_LLM_CALLS || '250', 10);
let totalLlmCalls = 0;

/**
 * Helper to extract real text content from an Omega agent RunOutput.
 * @param {any} response
 * @returns {string}
 */
export function extractAgentText(response) {
  if (!response) return '';
  if (typeof response.content === 'string') return response.content.trim();
  if (Array.isArray(response.content)) {
    const textParts = response.content
      .filter((part) => part && (part.type === 'text' || typeof part.text === 'string'))
      .map((part) => part.text || '');
    if (textParts.length > 0) return textParts.join('\n').trim();
  }
  if (typeof response.output === 'string') return response.output.trim();
  if (typeof response.text === 'string') return response.text.trim();
  return '';
}

/**
 * Execute LLM call with exponential backoff on HTTP 429 and quota tracking.
 * @param {Function} callFn
 * @param {number[]} backoffs
 * @returns {Promise<any>}
 */
async function callLlmWithRetry(callFn, backoffs = [10000, 25000, 60000]) {
  if (totalLlmCalls >= MAX_LLM_CALLS) {
    throw new Error(`LLM Call Budget Exceeded: ${totalLlmCalls}/${MAX_LLM_CALLS}`);
  }

  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    try {
      totalLlmCalls += 1;
      return await callFn();
    } catch (err) {
      const isRateLimit = String(err.message).includes('429') || String(err.message).toLowerCase().includes('rate');
      if (isRateLimit && attempt < backoffs.length) {
        const waitMs = backoffs[attempt];
        console.warn(`[NightGuard] HTTP 429 Rate limit detected. Backing off for ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
  }
}

/**
 * Sanitize an identifier for safe filesystem path construction.
 * @param {string} id
 * @returns {string}
 */
export function sanitizeId(id) {
  return String(id || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'default';
}

/**
 * Safely resolve and validate path within base directory to prevent path traversal.
 * Compliant with jssecurity:S8707 using canonical realpath check.
 * @param {string} baseDir
 * @param {string} userPath
 * @returns {string}
 */
export function safeResolvePath(baseDir, userPath) {
  const baseCanonical = fs.realpathSync(path.resolve(baseDir));
  const candidate = path.resolve(baseCanonical, userPath);
  const resolved = fs.existsSync(candidate) ? fs.realpathSync(candidate) : candidate;

  if (resolved !== baseCanonical && !resolved.startsWith(baseCanonical + path.sep)) {
    throw new Error(`Path traversal violation: ${userPath} outside ${baseDir}`);
  }
  return resolved;
}

/**
 * Get current git commit SHA from repository safely.
 * @param {string} repoDir
 * @returns {string}
 */
function getGitCommitSha(repoDir = '.') {
  try {
    const safeRepo = safeResolvePath(process.cwd(), repoDir);
    // Explicit fixed binary search without relying on arbitrary PATH resolution
    const gitBin = process.platform === 'win32'
      ? 'C:\\Program Files\\Git\\cmd\\git.exe'
      : '/usr/bin/git';
    const binToRun = fs.existsSync(gitBin) ? gitBin : 'git';

    return execSync(`"${binToRun}" rev-parse HEAD`, {
      cwd: safeRepo,
      stdio: ['ignore', 'pipe', 'ignore']
    }).toString().trim();
  } catch {
    return 'UNKNOWN_SHA';
  }
}

/**
 * Atomic checkpoint writer (.tmp + rename).
 * @param {string} filePath
 * @param {object} data
 */
export function writeAtomicCheckpoint(filePath, data) {
  const safeFile = safeResolvePath(process.cwd(), filePath);
  const dir = path.dirname(safeFile);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const tmpPath = `${safeFile}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, safeFile);
}

/**
 * Append line to JSONL audit file.
 * @param {string} filePath
 * @param {object} record
 */
export function appendJsonl(filePath, record) {
  const safeFile = safeResolvePath(process.cwd(), filePath);
  const dir = path.dirname(safeFile);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const line = `${JSON.stringify({ timestamp: new Date().toISOString(), ...record })}\n`;
  fs.appendFileSync(safeFile, line, 'utf-8');
}

/**
 * Create the Triage Omega Agent.
 */
export function createTriageAgent(model = DEFAULT_MODEL) {
  return agent({
    name: 'TriageAgent',
    model: `google:${model}`,
    instructions: [
      'You are NightGuard Triage Agent.',
      'Analyze the provided security/hygiene findings and select the single highest-priority, safest finding to fix.',
      'Produce a concise remediation brief (2-3 sentences) detailing the exact file, defect, and expected fix.'
    ].join(' ')
  });
}

/**
 * Create the Reviewer Omega Agent.
 */
export function createReviewerAgent(model = DEFAULT_MODEL) {
  return agent({
    name: 'ReviewerAgent',
    model: `google:${model}`,
    instructions: [
      'You are NightGuard Reviewer Agent.',
      'Evaluate the proposed git diff and the Gatekeeper verification verdict (pytest + SonarQube).',
      'If Gatekeeper approved is false, output a succinct rejection note detailing what failed.',
      'If Gatekeeper approved is true, output a clean handover summary confirming tests and quality gate passed.'
    ].join(' ')
  });
}

/**
 * Execute a single NightGuard pass across all steps with crash-safe checkpointing.
 * @param {object} options
 * @param {string} options.runId
 * @param {string} [options.targetRepo='./target-repo']
 * @param {boolean} [options.resume=false]
 * @param {Set<string>} [options.processedFindingIds=new Set()]
 * @returns {Promise<object>}
 */
export async function runPass({
  runId,
  targetRepo = './target-repo',
  resume = false,
  processedFindingIds = new Set()
}) {
  const cleanRunId = sanitizeId(runId);
  const safeTarget = safeResolvePath(process.cwd(), targetRepo);
  const runsDir = safeResolvePath(process.cwd(), 'runs');
  const checkpointFile = path.join(runsDir, `${cleanRunId}.checkpoint.json`);
  const runJsonl = path.join(runsDir, `${cleanRunId}.jsonl`);
  const shiftJsonl = path.join(runsDir, 'night-shift.jsonl');

  const logEvent = (event, data = {}) => {
    console.log(`[NightGuard] [${cleanRunId}] ${event}`);
    appendJsonl(runJsonl, { runId: cleanRunId, event, ...data });
    appendJsonl(shiftJsonl, { runId: cleanRunId, event, ...data });
  };

  let state = {
    runId: cleanRunId,
    targetRepo: safeTarget,
    step: 'init',
    completedSteps: [],
    findings: [],
    selectedFinding: null,
    triageBrief: '',
    patchResult: null,
    verification: null,
    reviewNotes: '',
    error: null,
    startTime: new Date().toISOString()
  };

  // Resume check
  if (resume && fs.existsSync(checkpointFile)) {
    try {
      const saved = JSON.parse(fs.readFileSync(checkpointFile, 'utf-8'));
      state = { ...saved, resumeCount: (saved.resumeCount || 0) + 1 };
      logEvent('resumed_from_step', { fromStep: state.step });
    } catch (e) {
      logEvent('resume_failed_read_checkpoint', { error: e.message });
    }
  }

  const saveStep = (stepName) => {
    state.step = stepName;
    if (!state.completedSteps.includes(stepName)) {
      state.completedSteps.push(stepName);
    }
    writeAtomicCheckpoint(checkpointFile, state);
  };

  const isStepDone = (name) => state.completedSteps.includes(name);

  // Step 1: Scan
  if (!isStepDone('scan')) {
    logEvent('step_start', { step: 'scan' });
    state.findings = await scanTargetRepo(targetRepo);
    saveStep('scan');
    logEvent('step_complete', { step: 'scan', count: state.findings.length });
  }

  // Filter out already processed findings in this overnight shift
  const availableFindings = state.findings.filter((f) => !processedFindingIds.has(f.id));

  // Step 2: Triage
  if (!isStepDone('triage')) {
    logEvent('step_start', { step: 'triage' });
    if (availableFindings.length > 0) {
      state.selectedFinding = availableFindings[0];

      // LLM Triage Agent
      try {
        const triageAgent = createTriageAgent();
        const response = await callLlmWithRetry(() =>
          runAgent(triageAgent, `Findings list:\n${JSON.stringify(availableFindings.slice(0, 5), null, 2)}\nSelect finding and provide brief:`)
        );
        const parsedText = extractAgentText(response);
        state.triageBrief = parsedText || `Triage completed for ${state.selectedFinding.id}: ${state.selectedFinding.title}`;
      } catch (err) {
        state.triageBrief = `Triage error (${err.message}): fallback selected ${state.selectedFinding.id}`;
      }
    } else {
      state.selectedFinding = null;
      state.triageBrief = 'No new unhandled findings available.';
    }
    saveStep('triage');
    logEvent('step_complete', { step: 'triage', selected: state.selectedFinding?.id });

    // Drill pause for pull-the-plug test
    if (process.env.PAUSE_FOR_DRILL === '1') {
      logEvent('drill_pause', { message: 'Checkpoint saved after triage. Kill process now with Ctrl+C and run resume.' });
      console.log('\n⚠️ [NightGuard DRILL] Checkpoint saved after triage. Kill process now with Ctrl+C and run resume. Pausing 25s...');
      await sleep(25000);
    }
  }

  // Step 3: Patch (Tirion Worker)
  if (!isStepDone('patch')) {
    logEvent('step_start', { step: 'patch' });
    if (state.selectedFinding) {
      state.patchResult = await runTirionWorker({
        finding: state.selectedFinding,
        targetRepo
      });
      processedFindingIds.add(state.selectedFinding.id);
    } else {
      state.patchResult = { ok: false, branch: 'none', diff: '', exitCode: 0, error: 'No finding to patch' };
    }
    saveStep('patch');
    logEvent('step_complete', { step: 'patch', ok: state.patchResult.ok, branch: state.patchResult.branch });
  }

  // Step 4: Verify (Gatekeeper)
  if (!isStepDone('verify')) {
    logEvent('step_start', { step: 'verify' });
    const patchOk = Boolean(state.patchResult?.ok && state.patchResult?.diff?.trim());

    if (!patchOk) {
      state.verification = {
        approved: false,
        reason: 'PATCH_FAILED_OR_EMPTY',
        pytest: null,
        sonar: null
      };
    } else {
      const projectKey = process.env.SONAR_PROJECT_KEY || 'Amarks14_nightguard';
      const sonarToken = process.env.SONAR_TOKEN || '';

      state.verification = await verifyPatch({
        targetRepo,
        projectKey,
        sonarToken
      });
    }
    saveStep('verify');
    logEvent('step_complete', { step: 'verify', approved: state.verification.approved, reason: state.verification.reason });
  }

  // Step 5: Review (Reviewer Agent)
  if (!isStepDone('review')) {
    logEvent('step_start', { step: 'review' });
    try {
      const reviewerAgent = createReviewerAgent();
      const reviewInput = [
        `Target Branch: ${state.patchResult?.branch}`,
        `Gatekeeper Verdict: ${state.verification?.approved ? 'APPROVED' : 'REJECTED'} (${state.verification?.reason})`,
        `Git Diff:\n${(state.patchResult?.diff || '').slice(0, 1000)}`
      ].join('\n');

      const response = await callLlmWithRetry(() => runAgent(reviewerAgent, reviewInput));
      const parsedText = extractAgentText(response);
      state.reviewNotes = parsedText || `Review completed. Verdict: ${state.verification?.approved ? 'APPROVED' : 'REJECTED'}`;
    } catch (err) {
      state.reviewNotes = `Review error (${err.message}): Verdict is ${state.verification?.approved ? 'APPROVED' : 'REJECTED'}`;
    }
    saveStep('review');
    logEvent('step_complete', { step: 'review' });
  }

  // Step 6: Report
  if (!isStepDone('report')) {
    logEvent('step_start', { step: 'report' });
    saveStep('report');
    logEvent('step_complete', { step: 'report' });
  }

  state.endTime = new Date().toISOString();
  writeAtomicCheckpoint(checkpointFile, state);
  return state;
}

/**
 * Overnight multi-pass loop scheduler.
 * @param {string} [targetRepo='./target-repo']
 */
export async function runOvernightShift(targetRepo = './target-repo') {
  const shiftHours = Number.parseFloat(process.env.SHIFT_HOURS || '6.15');
  const passIntervalMin = Number.parseFloat(process.env.PASS_INTERVAL_MIN || '15');
  const totalShiftMs = shiftHours * 60 * 60 * 1000;
  const intervalMs = passIntervalMin * 60 * 1000;

  const startTime = Date.now();
  const shiftId = `shift-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const processedFindingIds = new Set();
  const passes = [];
  let passNumber = 1;

  console.log(`[NightGuard] Starting overnight shift ${shiftId} (${shiftHours}h window, interval ${passIntervalMin}m)...`);

  while (Date.now() - startTime < totalShiftMs) {
    const runId = `pass-${String(passNumber).padStart(3, '0')}`;
    console.log(`\n================== [NightGuard Pass ${runId}] ==================`);

    try {
      const passState = await runPass({
        runId,
        targetRepo,
        resume: false,
        processedFindingIds
      });
      passes.push(passState);
    } catch (err) {
      console.error(`[NightGuard Pass ${runId} Error]:`, err);
    }

    // Refresh aggregated morning reports
    await updateAggregatedReport({ shiftId, startTime: new Date(startTime).toISOString(), passes, targetRepo });

    passNumber += 1;
    const remainingMs = totalShiftMs - (Date.now() - startTime);
    if (remainingMs <= 0) break;

    const waitMs = Math.min(intervalMs, remainingMs);
    console.log(`[NightGuard] Pass completed. Sleeping for ${(waitMs / 60000).toFixed(1)} min before next pass...`);
    await sleep(waitMs);
  }

  console.log(`[NightGuard] Overnight shift completed. Final reports written to runs/`);
}

/**
 * Compile passes into Morning Report data and save to runs/.
 */
async function updateAggregatedReport({ shiftId, startTime, passes, targetRepo }) {
  const projectKey = process.env.SONAR_PROJECT_KEY || 'Amarks14_nightguard';
  let sonarStatus = 'UNKNOWN';
  try {
    const gate = await checkSonarQualityGate(projectKey, process.env.SONAR_TOKEN);
    sonarStatus = gate.status;
  } catch {
    sonarStatus = 'UNAVAILABLE';
  }

  const allFindings = [];
  const allPatches = [];
  const allVerdicts = [];
  const issuesNeedingAttention = [];
  const resumes = [];

  for (const p of passes) {
    if (p.findings) allFindings.push(...p.findings);
    if (p.patchResult && p.patchResult.branch !== 'none') {
      allPatches.push({
        branch: p.patchResult.branch,
        findingId: p.selectedFinding?.id || 'unknown',
        exitCode: p.patchResult.exitCode,
        ok: p.patchResult.ok,
        error: p.patchResult.error
      });

      if (!p.patchResult.ok || p.patchResult.exitCode !== 0) {
        issuesNeedingAttention.push({
          title: `Patch Worker Failed on branch ${p.patchResult.branch}`,
          details: p.patchResult.error || `Tirion worker exited with code ${p.patchResult.exitCode}`
        });
      }
    }
    if (p.verification) {
      allVerdicts.push({
        verdict: p.verification.approved ? 'APPROVED' : 'REJECTED',
        branch: p.patchResult?.branch || 'current',
        reason: p.verification.reason
      });

      if (!p.verification.approved) {
        issuesNeedingAttention.push({
          title: `Rejected Patch on ${p.patchResult?.branch || 'target'}`,
          details: `Verification failed: ${p.verification.reason}`
        });
      }
    }
    if (p.findings && p.findings.length === 0 && p.step === 'scan') {
      issuesNeedingAttention.push({
        title: `Empty Scan Results on Pass ${p.runId}`,
        details: 'No findings were detected or scanner skipped.'
      });
    }
    if (p.resumeCount) {
      resumes.push({
        passId: p.runId,
        fromStep: p.completedSteps[p.completedSteps.length - 1] || 'init',
        timestamp: p.startTime
      });
    }
  }

  const reportData = {
    shiftId,
    startTime,
    endTime: new Date().toISOString(),
    durationSeconds: Math.floor((Date.now() - new Date(startTime).getTime()) / 1000),
    totalPasses: passes.length,
    resumes,
    sonarStatus,
    commitSha: getGitCommitSha(targetRepo),
    findings: allFindings,
    patches: allPatches,
    verdicts: allVerdicts,
    issuesNeedingAttention
  };

  await writeMorningReports(reportData, 'runs');

  // Also write runs/shift-summary.json
  await fsp.writeFile(
    path.join('runs', 'shift-summary.json'),
    JSON.stringify(reportData, null, 2),
    'utf-8'
  );
}

// CLI Command Dispatcher
const command = process.argv[2];
const arg1 = process.argv[3];
const arg2 = process.argv[4];

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'))) {
  if (command === 'start') {
    const runId = arg1 || `run-${Date.now()}`;
    const target = arg2 || './target-repo';
    runPass({ runId, targetRepo: target, resume: false })
      .then((state) => {
        return updateAggregatedReport({
          shiftId: runId,
          startTime: state.startTime,
          passes: [state],
          targetRepo: target
        });
      })
      .then(() => console.log(`[NightGuard] Run ${runId} finished. Reports saved to runs/.`))
      .catch((err) => {
        console.error('[NightGuard] Run failed:', err);
        process.exit(1);
      });
  } else if (command === 'resume') {
    const runId = arg1;
    if (!runId) {
      console.error('Usage: node src/shift.mjs resume <runId>');
      process.exit(1);
    }
    runPass({ runId, targetRepo: arg2 || './target-repo', resume: true })
      .then((state) => {
        return updateAggregatedReport({
          shiftId: runId,
          startTime: state.startTime,
          passes: [state],
          targetRepo: arg2 || './target-repo'
        });
      })
      .then(() => console.log(`[NightGuard] Resumed run ${runId} finished. Reports updated.`))
      .catch((err) => {
        console.error('[NightGuard] Resume failed:', err);
        process.exit(1);
      });
  } else if (command === 'overnight') {
    const target = arg1 || './target-repo';
    runOvernightShift(target).catch((err) => {
      console.error('[NightGuard] Overnight shift fatal error:', err);
      process.exit(1);
    });
  } else {
    console.log('NightGuard Autonomous Shift Orchestrator');
    console.log('Commands:');
    console.log('  node src/shift.mjs start <runId> [targetRepo]');
    console.log('  node src/shift.mjs resume <runId>');
    console.log('  node src/shift.mjs overnight [targetRepo]');
  }
}

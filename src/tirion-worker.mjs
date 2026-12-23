import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';

const execFileAsync = promisify(execFile);

/**
 * Execute a command safely via child_process.execFile.
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} cwd
 * @param {number} [timeoutMs]
 * @returns {Promise<{ stdout: string, stderr: string, exitCode: number }>}
 */
async function runCmd(cmd, args, cwd, timeoutMs) {
  try {
    const options = { cwd, maxBuffer: 10 * 1024 * 1024 };
    if (typeof timeoutMs === 'number' && timeoutMs > 0) {
      options.timeout = timeoutMs;
    }
    const { stdout, stderr } = await execFileAsync(cmd, args, options);
    return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode: 0 };
  } catch (err) {
    return {
      stdout: err.stdout ? String(err.stdout).trim() : '',
      stderr: err.stderr ? String(err.stderr).trim() : err.message,
      exitCode: err.code ?? 1
    };
  }
}

/**
 * Safely resolve and validate path within base directory to prevent path traversal.
 * Compliant with jssecurity:S8707: validates against null bytes, leading dashes,
 * canonicalizes root and target, and verifies realpath containment.
 * @param {string} baseDir
 * @param {string} userPath
 * @returns {string}
 */
function safeResolvePath(baseDir, userPath) {
  if (typeof userPath !== 'string' || userPath.includes('\0') || userPath.trim().startsWith('-')) {
    throw new Error(`Invalid path argument: ${userPath}`);
  }

  const allowedRoot = path.resolve(baseDir);
  const resolved = path.resolve(allowedRoot, userPath);

  if (resolved !== allowedRoot && !resolved.startsWith(allowedRoot + path.sep)) {
    throw new Error(`Path traversal violation: ${userPath} outside ${baseDir}`);
  }

  if (fsSync.existsSync(resolved)) {
    const realRoot = fsSync.realpathSync(allowedRoot);
    const realTarget = fsSync.realpathSync(resolved);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      throw new Error(`Path traversal symlink violation: ${userPath} outside ${baseDir}`);
    }
    return realTarget;
  }

  return resolved;
}

/**
 * Extract a bounded code snippet around the target line.
 * @param {string} targetRepo
 * @param {string} relativeFilePath
 * @param {number} line
 * @param {number} windowSize
 * @returns {Promise<string>}
 */
export async function getTrimmedSnippet(targetRepo, relativeFilePath, line = 1, windowSize = 40) {
  try {
    const safeTarget = safeResolvePath(process.cwd(), targetRepo);
    const fullPath = safeResolvePath(safeTarget, relativeFilePath);
    const content = await fs.readFile(fullPath, 'utf-8');
    const lines = content.split('\n');

    const start = Math.max(0, line - 1 - windowSize);
    const end = Math.min(lines.length, line + windowSize);

    return lines
      .slice(start, end)
      .map((text, idx) => `${start + idx + 1}: ${text}`)
      .join('\n');
  } catch (err) {
    return `[Unable to read snippet: ${err.message}]`;
  }
}

/**
 * Sanitize finding id for git branch names using strict allowlist.
 * @param {string} id
 * @returns {string}
 */
function sanitizeBranchName(id) {
  const cleanId = String(id || 'issue').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 40);
  return cleanId.startsWith('-') ? `issue${cleanId}` : cleanId;
}

/**
 * Create and checkout a dedicated git branch in target repo safely.
 * @param {string} targetRepo
 * @param {string} branchName
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
async function checkoutFixBranch(targetRepo, branchName) {
  const switchResult = await runCmd('git', ['checkout', '-B', branchName], targetRepo);
  if (switchResult.exitCode !== 0) {
    const errText = switchResult.stderr || switchResult.stdout || 'Unknown git checkout error';
    return { ok: false, error: `Failed to checkout branch ${branchName}: ${errText}` };
  }
  return { ok: true };
}

/**
 * Get current git diff in the target repo against base branch or working tree.
 * @param {string} targetRepo
 * @param {string} [baseBranch='main']
 * @returns {Promise<string>}
 */
async function getTargetRepoDiff(targetRepo, baseBranch = 'main') {
  // First check if there are committed changes relative to the base branch
  const branchDiff = await runCmd('git', ['diff', `${baseBranch}..HEAD`], targetRepo);
  if (branchDiff.stdout) {
    return branchDiff.stdout;
  }
  // Otherwise check uncommitted working tree changes
  const { stdout } = await runCmd('git', ['diff'], targetRepo);
  return stdout;
}

/**
 * Build prompt instructing Tirion to resolve the security defect and write a regression test.
 * @param {object} finding
 * @param {string} snippet
 * @returns {string}
 */
function buildWorkerPrompt(finding, snippet) {
  return [
    `Security defect found in ${finding.file} at line ${finding.line}:`,
    `Issue: ${finding.title}`,
    `Description: ${finding.description}`,
    '',
    'Code context:',
    '```python',
    snippet,
    '```',
    '',
    'Task:',
    `1. Apply the fix directly in ${finding.file}.`,
    '2. Write test_security.py with pytest regression tests.',
    '3. Run pytest once, and stop — do not run extra checks.',
    'Do not make unrelated changes.'
  ].join('\n');
}

/**
 * Resolve the real Tirion executable across platforms to avoid spawn EINVAL with .cmd shims.
 * @returns {string}
 */
export function resolveTirionExecutable() {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
    const directExe = path.join(localAppData, 'Programs', 'tirion', 'tirion.exe');
    if (fsSync.existsSync(directExe)) {
      return directExe;
    }
  }
  return 'tirion';
}

/**
 * Headless worker taking one finding and running Tirion to fix it.
 * @param {object} params
 * @param {object} params.finding
 * @param {string} [params.targetRepo='./target-repo']
 * @param {number} [params.timeout=420]
 * @param {number} [params.windowSize=40]
 * @returns {Promise<{ ok: boolean, branch: string, diff: string, exitCode: number, error: string | null }>}
 */
export async function runTirionWorker({
  finding,
  targetRepo = './target-repo',
  timeout = 420,
  windowSize = 40
}) {
  const resolvedTarget = path.resolve(targetRepo);
  const branchName = `nightguard/fix-${sanitizeBranchName(finding.id || 'issue')}`;

  const branchRes = await checkoutFixBranch(resolvedTarget, branchName);
  if (!branchRes.ok) {
    return {
      ok: false,
      branch: branchName,
      diff: '',
      exitCode: 1,
      error: branchRes.error || `Failed to create or checkout branch ${branchName}`
    };
  }

  const snippet = await getTrimmedSnippet(resolvedTarget, finding.file, finding.line, windowSize);
  const prompt = buildWorkerPrompt(finding, snippet);

  const tirionBin = resolveTirionExecutable();
  const tirionArgs = [
    '--prompt', prompt,
    '-C', resolvedTarget,
    '--timeout', String(timeout),
    '--prompt-permission-mode', 'fail-on-ask'
  ];

  // 450s Node child_process timeout (slightly higher than the 420s Tirion internal timeout)
  const childTimeoutMs = 450 * 1000;
  const execution = await runCmd(tirionBin, tirionArgs, resolvedTarget, childTimeoutMs);
  const diff = await getTargetRepoDiff(resolvedTarget, 'main');

  const isSuccess = execution.exitCode === 0 && diff.length > 0;
  const tailOutput = (execution.stderr || execution.stdout).slice(-1000).trim();

  return {
    ok: isSuccess,
    branch: branchName,
    diff,
    exitCode: execution.exitCode,
    error: isSuccess ? null : (tailOutput || 'Tirion worker produced no diff or failed')
  };
}

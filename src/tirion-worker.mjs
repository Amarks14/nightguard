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
 * @returns {Promise<{ stdout: string, stderr: string, exitCode: number }>}
 */
async function runCmd(cmd, args, cwd) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { cwd, maxBuffer: 10 * 1024 * 1024 });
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
 * Create and checkout a dedicated git branch in target repo.
 * Passes '--' to child_process execFile to prevent argument injection.
 * @param {string} targetRepo
 * @param {string} branchName
 * @returns {Promise<boolean>}
 */
async function checkoutFixBranch(targetRepo, branchName) {
  const checkoutResult = await runCmd('git', ['checkout', '-b', '--', branchName], targetRepo);
  if (checkoutResult.exitCode !== 0) {
    // If branch already exists, switch to it
    const switchResult = await runCmd('git', ['checkout', '--', branchName], targetRepo);
    return switchResult.exitCode === 0;
  }
  return true;
}

/**
 * Get current git diff in the target repo.
 * @param {string} targetRepo
 * @returns {Promise<string>}
 */
async function getTargetRepoDiff(targetRepo) {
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
    `1. Apply a clean, minimal fix directly in ${finding.file}.`,
    '2. Add a comprehensive regression test in pytest format to verify the security fix.',
    '3. Ensure existing tests continue to pass.',
    'Do not make unrelated changes.'
  ].join('\n');
}

/**
 * Headless worker taking one finding and running Tirion to fix it.
 * @param {object} params
 * @param {object} params.finding
 * @param {string} [params.targetRepo='./target-repo']
 * @param {number} [params.timeout=180]
 * @param {number} [params.windowSize=40]
 * @returns {Promise<{ ok: boolean, branch: string, diff: string, exitCode: number, error: string | null }>}
 */
export async function runTirionWorker({
  finding,
  targetRepo = './target-repo',
  timeout = 180,
  windowSize = 40
}) {
  const resolvedTarget = path.resolve(targetRepo);
  const branchName = `nightguard/fix-${sanitizeBranchName(finding.id || 'issue')}`;

  const branchCreated = await checkoutFixBranch(resolvedTarget, branchName);
  if (!branchCreated) {
    return {
      ok: false,
      branch: branchName,
      diff: '',
      exitCode: 1,
      error: `Failed to create or checkout branch ${branchName}`
    };
  }

  const snippet = await getTrimmedSnippet(resolvedTarget, finding.file, finding.line, windowSize);
  const prompt = buildWorkerPrompt(finding, snippet);

  const tirionBin = process.platform === 'win32' ? 'tirion.cmd' : 'tirion';
  const tirionArgs = [
    '--prompt', prompt,
    '--cd', resolvedTarget,
    '--timeout', String(timeout),
    '--prompt-permission-mode', 'fail-on-ask'
  ];

  const execution = await runCmd(tirionBin, tirionArgs, resolvedTarget);
  const diff = await getTargetRepoDiff(resolvedTarget);

  const isSuccess = execution.exitCode === 0 && diff.length > 0;

  return {
    ok: isSuccess,
    branch: branchName,
    diff,
    exitCode: execution.exitCode,
    error: execution.exitCode === 0 ? null : (execution.stderr || execution.stdout || 'Tirion worker failed')
  };
}

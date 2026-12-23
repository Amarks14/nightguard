import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';

const execFileAsync = promisify(execFile);

const SEVERITY_WEIGHTS = {
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1
};

/**
 * Resolve path to binary in a python virtual environment across platforms.
 * Checks target directory first, then current working directory / root.
 * @param {string} repoPath
 * @param {string} binaryName
 * @returns {Promise<string>}
 */
export async function resolveVenvBin(repoPath, binaryName) {
  const isWindows = process.platform === 'win32';
  const binDir = isWindows ? path.join('.venv', 'Scripts') : path.join('.venv', 'bin');
  const binExt = isWindows ? '.exe' : '';
  const candidatePaths = [
    path.resolve(repoPath, binDir, `${binaryName}${binExt}`),
    path.resolve(process.cwd(), binDir, `${binaryName}${binExt}`)
  ];

  for (const candidate of candidatePaths) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // continue to next candidate
    }
  }

  return binaryName;
}

/**
 * Helper to run an executable with arguments safely.
 * @param {string} command
 * @param {string[]} args
 * @param {string} cwd
 * @returns {Promise<{ stdout: string, stderr: string, exitCode: number }>}
 */
async function runCommand(command, args, cwd) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, { cwd, maxBuffer: 10 * 1024 * 1024 });
    return { stdout, stderr, exitCode: 0 };
  } catch (err) {
    return {
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
      exitCode: err.code ?? 1
    };
  }
}

/**
 * Run Bandit security linter on the target python repository.
 * @param {string} targetRepo
 * @returns {Promise<Array<object>>}
 */
export async function runBandit(targetRepo) {
  const banditBin = await resolveVenvBin(targetRepo, 'bandit');
  const { stdout } = await runCommand(banditBin, ['-r', '.', '-f', 'json', '-q'], targetRepo);

  if (!stdout.trim()) {
    return [];
  }

  try {
    const parsed = JSON.parse(stdout);
    const results = Array.isArray(parsed.results) ? parsed.results : [];

    return results.map((item, index) => ({
      id: `bandit-${item.test_id || index}-${item.line_number || 0}`,
      tool: 'bandit',
      file: item.filename ? path.relative(targetRepo, path.resolve(targetRepo, item.filename)) : 'unknown',
      line: item.line_number ?? 0,
      severity: (item.issue_severity || 'LOW').toUpperCase(),
      title: item.test_name || item.issue_text || 'Bandit Finding',
      description: item.issue_text || ''
    }));
  } catch {
    return [];
  }
}

/**
 * Check if a URL responds with status 200.
 * @param {string} urlString
 * @param {number} timeoutMs
 * @returns {Promise<boolean>}
 */
function isEndpointReachable(urlString, timeoutMs = 2000) {
  return new Promise((resolve) => {
    try {
      const url = new URL(urlString);
      const client = url.protocol === 'https:' ? https : http;
      const req = client.get(urlString, { timeout: timeoutMs }, (res) => {
        resolve(res.statusCode >= 200 && res.statusCode < 400);
        res.resume();
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    } catch {
      resolve(false);
    }
  });
}

/**
 * Run Schemathesis property tests if target server is live.
 * @param {string} targetUrl
 * @param {string} targetRepo
 * @returns {Promise<Array<object>>}
 */
export async function runSchemathesis(targetUrl, targetRepo = '.') {
  if (!targetUrl) return [];

  const openApiUrl = `${targetUrl.replace(/\/$/, '')}/openapi.json`;
  const isLive = await isEndpointReachable(openApiUrl);
  if (!isLive) {
    return [];
  }

  const schemathesisBin = await resolveVenvBin(targetRepo, 'schemathesis');
  const { stdout } = await runCommand(schemathesisBin, ['run', openApiUrl, '--format', 'json'], targetRepo);

  if (!stdout.trim()) {
    return [];
  }

  const findings = [];
  try {
    const lines = stdout.split('\n').filter(Boolean);
    for (const line of lines) {
      try {
        const event = JSON.parse(line);
        if (event.status === 'failure' || event.status === 'error') {
          findings.push({
            id: `schemathesis-${event.method || 'API'}-${event.path || 'endpoint'}`,
            tool: 'schemathesis',
            file: event.path || 'openapi.json',
            line: 0,
            severity: 'HIGH',
            title: `Schemathesis Failure: ${event.method || 'GET'} ${event.path || ''}`,
            description: event.error || event.message || 'API endpoint contract or 500 error failure'
          });
        }
      } catch {
        // ignore non-json lines in streaming output
      }
    }
  } catch {
    return [];
  }

  return findings;
}

/**
 * Safely resolve and validate path within base directory to prevent path traversal.
 * Compliant with jssecurity:S8707: validates against null bytes, leading dashes,
 * canonicalizes root and target, and verifies realpath containment.
 * @param {string} baseDir
 * @param {string} userPath
 * @returns {string}
 */
export function safeResolvePath(baseDir, userPath) {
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
 * Scan Python source files recursively.
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
async function getPythonFiles(dir) {
  const safeDir = safeResolvePath(process.cwd(), dir);
  const entries = await fs.readdir(safeDir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = safeResolvePath(safeDir, entry.name);
    if (entry.isDirectory()) {
      if (!['.venv', 'venv', '__pycache__', '.git', 'node_modules'].includes(entry.name)) {
        files.push(...(await getPythonFiles(fullPath)));
      }
    } else if (entry.isFile() && entry.name.endsWith('.py')) {
      files.push(fullPath);
    }
  }
  return files;
}

/**
 * Inspect Python lines for insecure FastAPI hygiene patterns.
 * @param {string} filePath
 * @param {string} targetRepo
 * @returns {Promise<Array<object>>}
 */
async function inspectPythonFile(filePath, targetRepo) {
  const safeFile = safeResolvePath(process.cwd(), filePath);
  const content = await fs.readFile(safeFile, 'utf-8');
  const lines = content.split('\n');
  const relativeFile = path.relative(targetRepo, filePath);
  const issues = [];

  const hasHashingImport = /from\s+(passlib|bcrypt|hashlib|argon2)|import\s+(bcrypt|hashlib)/.test(content);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    // Pattern 1: Plaintext password assignment/storage without hashing
    if (/password\s*=\s*['"][^'"]+['"]/.test(line)) {
      issues.push({
        id: `fastapi-hardcoded-pwd-${lineNum}`,
        tool: 'fastapi-audit',
        file: relativeFile,
        line: lineNum,
        severity: 'HIGH',
        title: 'Hardcoded Password Literal',
        description: 'Hardcoded password string detected. Use environment variables or a secrets manager.'
      });
    }

    const lowerLine = line.toLowerCase();
    const hasUserRegistration = lowerLine.includes('def register') ||
      lowerLine.includes('def create_user') ||
      lowerLine.includes('def save_user') ||
      lowerLine.includes('def set_password');

    if (!hasHashingImport && hasUserRegistration) {
      issues.push({
        id: `fastapi-unhashed-pwd-${lineNum}`,
        tool: 'fastapi-audit',
        file: relativeFile,
        line: lineNum,
        severity: 'HIGH',
        title: 'Missing Password Hashing',
        description: 'User registration/credential handling detected without standard password hashing imports (passlib, bcrypt, argon2).'
      });
    }

    // Pattern 2: Wildcard CORS configuration
    if (/allow_origins\s*=\s*\[\s*['"]\*['"]\s*\]/.test(line)) {
      issues.push({
        id: `fastapi-wildcard-cors-${lineNum}`,
        tool: 'fastapi-audit',
        file: relativeFile,
        line: lineNum,
        severity: 'MEDIUM',
        title: 'Overly Permissive CORS Policy',
        description: 'CORSMiddleware configured with allow_origins=["*"], which permits any origin to access the API.'
      });
    }

    // Pattern 3: Password exposed directly in Pydantic response models
    if (line.includes('Response(') && line.includes('BaseModel')) {
      for (let j = i + 1; j < Math.min(i + 15, lines.length); j++) {
        if (/^\s*class\s+/.test(lines[j])) break;
        if (/^\s*password\s*:/.test(lines[j])) {
          issues.push({
            id: `fastapi-password-response-${j + 1}`,
            tool: 'fastapi-audit',
            file: relativeFile,
            line: j + 1,
            severity: 'HIGH',
            title: 'Password Field in API Response Model',
            description: 'Response model contains a password field, potentially exposing credentials to clients.'
          });
          break;
        }
      }
    }
  }

  return issues;
}

/**
 * Audit FastAPI repo for hygiene and data exposure issues.
 * @param {string} targetRepo
 * @returns {Promise<Array<object>>}
 */
export async function runFastApiAudit(targetRepo) {
  try {
    const pythonFiles = await getPythonFiles(path.resolve(targetRepo));
    const results = await Promise.all(pythonFiles.map((file) => inspectPythonFile(file, targetRepo)));
    return results.flat();
  } catch {
    return [];
  }
}

/**
 * Deduplicate and sort findings by severity.
 * @param {Array<object>} findings
 * @returns {Array<object>}
 */
function deduplicateAndSortFindings(findings) {
  const seen = new Set();
  const unique = [];

  for (const item of findings) {
    const key = `${item.file}:${item.line}:${item.title}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }

  return unique.sort((a, b) => {
    const weightA = SEVERITY_WEIGHTS[a.severity] ?? 0;
    const weightB = SEVERITY_WEIGHTS[b.severity] ?? 0;
    return weightB - weightA;
  });
}

/**
 * Scan target Python repository using Bandit, Schemathesis, and FastAPI static rules.
 * @param {string} targetRepo
 * @param {object} options
 * @returns {Promise<Array<object>>}
 */
export async function scanTargetRepo(targetRepo = './target-repo', options = {}) {
  const targetServerUrl = options.targetServerUrl || process.env.TARGET_SERVER_URL;

  const [banditFindings, schemathesisFindings, auditFindings] = await Promise.all([
    runBandit(targetRepo),
    runSchemathesis(targetServerUrl, targetRepo),
    runFastApiAudit(targetRepo)
  ]);

  const allFindings = [...banditFindings, ...schemathesisFindings, ...auditFindings];
  return deduplicateAndSortFindings(allFindings);
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'))) {
  const target = process.env.TARGET_REPO || './target-repo';
  console.log(`[NightGuard Scout] Scanning repository: ${target}...`);
  scanTargetRepo(target)
    .then((findings) => {
      console.log(JSON.stringify(findings, null, 2));
      console.log(`[NightGuard Scout] Found ${findings.length} issue(s).`);
    })
    .catch((err) => {
      console.error('[NightGuard Scout] Error scanning repo:', err);
      process.exit(1);
    });
}

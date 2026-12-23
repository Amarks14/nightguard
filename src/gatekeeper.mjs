import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { resolveVenvBin } from './scanner.mjs';

const execFileAsync = promisify(execFile);

/**
 * Execute pytest in target repository using virtual environment python.
 * @param {string} targetRepo
 * @returns {Promise<{ ok: boolean, output: string, exitCode: number }>}
 */
export async function runPytest(targetRepo) {
  const pytestBin = await resolveVenvBin(targetRepo, 'pytest');

  try {
    const { stdout, stderr } = await execFileAsync(pytestBin, ['-q'], {
      cwd: targetRepo,
      maxBuffer: 5 * 1024 * 1024
    });
    return { ok: true, output: (stdout || stderr).trim(), exitCode: 0 };
  } catch (err) {
    const exitCode = err.code ?? 1;
    const output = (err.stdout ? String(err.stdout) : '') + (err.stderr ? String(err.stderr) : '');

    // Pytest exit code 5 means no tests were collected; fail verification
    if (exitCode === 5) {
      return { ok: false, output: 'No regression tests collected (pytest code 5)', exitCode: 5 };
    }

    return { ok: false, output: output.trim(), exitCode };
  }
}

/**
 * Query SonarQube Cloud Quality Gate status.
 * @param {string} projectKey
 * @param {string} [sonarToken]
 * @returns {Promise<{ status: string, conditions: Array<object>, raw: object }>}
 */
export async function checkSonarQualityGate(projectKey, sonarToken = '') {
  const url = `https://sonarcloud.io/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}`;

  const headers = {
    Accept: 'application/json'
  };

  if (sonarToken && sonarToken.trim()) {
    const basicAuth = Buffer.from(`${sonarToken.trim()}:`).toString('base64');
    headers.Authorization = `Basic ${basicAuth}`;
  }

  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error(`SonarCloud API error: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  const projectStatus = data.projectStatus || {};

  return {
    status: projectStatus.status || 'UNKNOWN',
    conditions: projectStatus.conditions || [],
    raw: data
  };
}

/**
 * Verify whether a proposed patch meets all quality and test gates.
 * @param {object} params
 * @param {string} params.targetRepo
 * @param {string} params.projectKey
 * @param {string} [params.sonarToken]
 * @returns {Promise<{ approved: boolean, reason: string, pytest: object, sonar: object | null }>}
 */
export async function verifyPatch({
  targetRepo = './target-repo',
  projectKey,
  sonarToken = process.env.SONAR_TOKEN
}) {
  const resolvedTarget = path.resolve(targetRepo);

  // 1. Pytest verification
  const pytestResult = await runPytest(resolvedTarget);
  if (!pytestResult.ok) {
    const failReason = pytestResult.exitCode === 5
      ? 'NO_REGRESSION_TESTS_COLLECTED'
      : 'PYTEST_FAILED';
    return {
      approved: false,
      reason: failReason,
      pytest: pytestResult,
      sonar: null
    };
  }

  // 2. SonarQube Quality Gate verification
  if (!projectKey) {
    return {
      approved: false,
      reason: 'MISSING_PROJECT_KEY',
      pytest: pytestResult,
      sonar: null
    };
  }

  try {
    const sonarResult = await checkSonarQualityGate(projectKey, sonarToken);
    const isSonarOk = sonarResult.status.toUpperCase() === 'OK';

    return {
      approved: isSonarOk,
      reason: isSonarOk ? 'APPROVED' : `QUALITY_GATE_${sonarResult.status.toUpperCase()}`,
      pytest: pytestResult,
      sonar: sonarResult
    };
  } catch (err) {
    return {
      approved: false,
      reason: `SONAR_CHECK_FAILED: ${err.message}`,
      pytest: pytestResult,
      sonar: null
    };
  }
}

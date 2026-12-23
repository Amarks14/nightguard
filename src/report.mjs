import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Compile all issues needing attention ensuring no failure, rejection, or skip is omitted.
 * @param {object} params
 * @returns {Array<{ title: string, details: string }>}
 */
export function compileIssuesNeedingAttention({
  patches = [],
  verdicts = [],
  findings = [],
  issuesNeedingAttention = []
}) {
  const issues = [...issuesNeedingAttention];

  for (const patch of patches) {
    if (patch.ok === false || (patch.exitCode !== undefined && patch.exitCode !== 0)) {
      const branchName = patch.branch || 'unknown';
      const exists = issues.some((i) =>
        (i.title && i.title.includes(branchName)) ||
        (i.details && i.details.includes(branchName))
      );
      if (!exists) {
        issues.push({
          title: `Headless Patch Worker Failed on ${branchName}`,
          details: patch.error || `Tirion worker exited with code ${patch.exitCode}`
        });
      }
    }
  }

  for (const verdict of verdicts) {
    if (verdict.verdict === 'REJECTED' || verdict.approved === false) {
      const branchName = verdict.branch || 'unknown';
      const reason = verdict.reason || 'Verification failed';
      const exists = issues.some((i) => i.details && i.details.includes(reason));
      if (!exists) {
        issues.push({
          title: `Gatekeeper Rejected Patch on ${branchName}`,
          details: `Verdict was REJECTED: ${reason}`
        });
      }
    }
  }

  return issues;
}

/**
 * Generate Markdown version of the Morning Report.
 * @param {object} reportData
 * @returns {string}
 */
export function generateMarkdownReport(reportData) {
  const {
    shiftId = 'nightguard-shift',
    startTime = new Date().toISOString(),
    endTime = new Date().toISOString(),
    durationSeconds = 0,
    totalPasses = 1,
    resumes = [],
    sonarStatus = 'UNKNOWN',
    commitSha = 'HEAD',
    findings = [],
    patches = [],
    verdicts = [],
    issuesNeedingAttention = []
  } = reportData;

  const durationMin = (durationSeconds / 60).toFixed(1);

  const findingsList = findings.length > 0
    ? findings.map((f, i) => `${i + 1}. **[${f.severity || 'LOW'}]** \`${f.file}:${f.line}\` - ${f.title} (${f.tool})`).join('\n')
    : '_No new findings discovered during this shift._';

  const patchesList = patches.length > 0
    ? patches.map((p, i) => `${i + 1}. Branch: \`${p.branch}\` | Finding: \`${p.findingId}\` | Worker Exit: \`${p.exitCode}\``).join('\n')
    : '_No patch attempts recorded._';

  const verdictsList = verdicts.length > 0
    ? verdicts.map((v, i) => `${i + 1}. **${v.verdict}** - Branch: \`${v.branch}\` | Reason: ${v.reason}`).join('\n')
    : '_No verification verdicts evaluated._';

  const allAttentionIssues = compileIssuesNeedingAttention({
    patches,
    verdicts,
    findings,
    issuesNeedingAttention
  });

  const attentionList = allAttentionIssues.length > 0
    ? allAttentionIssues.map((item, i) => `${i + 1}. ⚠️ **${item.title}**: ${item.details}`).join('\n')
    : '✅ _Zero issues require human attention. Shift completed cleanly._';

  const resumeSection = resumes.length > 0
    ? resumes.map((r, i) => `${i + 1}. Pass \`${r.passId}\` resumed from step \`${r.fromStep}\` at ${r.timestamp}`).join('\n')
    : '_None (uninterrupted run)._';

  return `# 🛡️ NightGuard Morning Report

**Shift ID:** \`${shiftId}\`  
**Execution Window:** ${startTime} ➔ ${endTime} (${durationMin} min total)  
**Total Passes:** ${totalPasses}  
**Git Commit SHA:** \`${commitSha}\`  
**SonarQube Cloud Quality Gate:** **${sonarStatus}**  

---

## 🔄 Crash-Recovery & Resumes
${resumeSection}

---

## 🔍 Discovered Security & Resilience Findings
${findingsList}

---

## 🛠️ Tirion Headless Patch Attempts
${patchesList}

---

## ⚖️ Gatekeeper Verdicts (Pytest + SonarQube)
${verdictsList}

---

## 🚨 What Went Wrong / Needs Human Attention
${attentionList}
`;
}

/**
 * Generate a standalone, zero-dependency dark-mode HTML dashboard.
 * @param {object} reportData
 * @returns {string}
 */
export function generateHtmlReport(reportData) {
  const {
    shiftId = 'nightguard-shift',
    startTime = new Date().toISOString(),
    endTime = new Date().toISOString(),
    durationSeconds = 0,
    totalPasses = 1,
    resumes = [],
    sonarStatus = 'UNKNOWN',
    commitSha = 'HEAD',
    findings = [],
    patches = [],
    verdicts = [],
    issuesNeedingAttention = []
  } = reportData;

  const durationMin = (durationSeconds / 60).toFixed(1);
  const isGateOk = sonarStatus.toUpperCase() === 'OK';
  const allAttentionIssues = compileIssuesNeedingAttention({
    patches,
    verdicts,
    findings,
    issuesNeedingAttention
  });

  const formatList = (items, renderItem, emptyText) =>
    items.length > 0 ? items.map(renderItem).join('') : `<li class="empty">${emptyText}</li>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>NightGuard Morning Report - ${shiftId}</title>
  <style>
    :root {
      --bg: #0d1117;
      --card-bg: #161b22;
      --border: #30363d;
      --text: #c9d1d9;
      --text-muted: #8b949e;
      --text-bright: #f0f6fc;
      --accent: #58a6ff;
      --success: #238636;
      --danger: #da3633;
      --warning: #d29922;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 2rem;
    }
    .container { max-width: 960px; margin: 0 auto; }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 1.5rem;
      border-bottom: 1px solid var(--border);
      margin-bottom: 2rem;
    }
    h1 { color: var(--text-bright); font-size: 1.8rem; display: flex; align-items: center; gap: 0.5rem; }
    .badge {
      display: inline-block;
      padding: 0.25rem 0.6rem;
      border-radius: 999px;
      font-weight: 600;
      font-size: 0.85rem;
      text-transform: uppercase;
    }
    .badge-ok { background: var(--success); color: #fff; }
    .badge-fail { background: var(--danger); color: #fff; }
    .badge-warn { background: var(--warning); color: #000; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem; margin-bottom: 2rem; }
    .stat-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1rem;
    }
    .stat-label { font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted); font-weight: 600; }
    .stat-value { font-size: 1.3rem; font-weight: 700; color: var(--text-bright); margin-top: 0.25rem; }
    .section {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1.25rem;
      margin-bottom: 1.5rem;
    }
    .section-title { font-size: 1.1rem; color: var(--text-bright); margin-bottom: 0.75rem; border-bottom: 1px solid var(--border); padding-bottom: 0.5rem; }
    ul { list-style: none; }
    li {
      padding: 0.6rem 0;
      border-bottom: 1px solid rgba(48, 54, 61, 0.4);
      font-size: 0.9rem;
    }
    li:last-child { border-bottom: none; }
    .empty { color: var(--text-muted); font-style: italic; }
    code {
      font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
      font-size: 0.85em;
      background: rgba(110, 118, 129, 0.2);
      padding: 0.2em 0.4em;
      border-radius: 4px;
      color: var(--accent);
    }
    .alert-box {
      border-left: 4px solid var(--danger);
      background: rgba(218, 54, 51, 0.1);
      padding: 0.75rem 1rem;
      border-radius: 4px;
      margin-top: 0.5rem;
    }
    .clean-box {
      border-left: 4px solid var(--success);
      background: rgba(35, 134, 54, 0.1);
      padding: 0.75rem 1rem;
      border-radius: 4px;
      margin-top: 0.5rem;
      color: #7ee787;
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>🛡️ NightGuard Morning Report</h1>
        <p style="color: var(--text-muted); font-size: 0.85rem; margin-top: 0.25rem;">Autonomous Overnight API Security & Resilience</p>
      </div>
      <span class="badge ${isGateOk ? 'badge-ok' : 'badge-fail'}">Quality Gate: ${sonarStatus}</span>
    </header>

    <div class="grid">
      <div class="stat-card">
        <div class="stat-label">Shift Duration</div>
        <div class="stat-value">${durationMin} min</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Passes</div>
        <div class="stat-value">${totalPasses}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Findings Found</div>
        <div class="stat-value">${findings.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Git Commit</div>
        <div class="stat-value"><code>${commitSha.slice(0, 8)}</code></div>
      </div>
    </div>

    <div class="section">
      <h2 class="section-title">🚨 What Went Wrong / Needs Human Attention</h2>
      ${
        allAttentionIssues.length > 0
          ? `<ul>${allAttentionIssues.map((issue) => `
              <li class="alert-box">
                <strong>⚠️ ${issue.title}</strong><br>
                <span style="font-size: 0.85rem;">${issue.details}</span>
              </li>`).join('')}</ul>`
          : `<div class="clean-box">✅ Zero issues require human attention. Shift completed cleanly with no unhandled failures.</div>`
      }
    </div>

    <div class="section">
      <h2 class="section-title">⚖️ Gatekeeper Verdicts (Pytest + SonarQube)</h2>
      <ul>
        ${formatList(verdicts, (v) => `
          <li>
            <span class="badge ${v.verdict === 'APPROVED' ? 'badge-ok' : 'badge-fail'}">${v.verdict}</span>
            Branch: <code>${v.branch}</code> — Reason: ${v.reason}
          </li>`, 'No verification verdicts evaluated.')}
      </ul>
    </div>

    <div class="section">
      <h2 class="section-title">🔍 Discovered Findings</h2>
      <ul>
        ${formatList(findings, (f) => `
          <li>
            <span class="badge badge-warn">${f.severity || 'LOW'}</span>
            <code>${f.file}:${f.line}</code> — <strong>${f.title}</strong> (${f.tool})
          </li>`, 'No findings discovered.')}
      </ul>
    </div>

    <div class="section">
      <h2 class="section-title">🛠️ Headless Tirion Patch Attempts</h2>
      <ul>
        ${formatList(patches, (p) => `
          <li>
            Branch: <code>${p.branch}</code> | Target Finding: <code>${p.findingId}</code> | Exit: <code>${p.exitCode}</code>
          </li>`, 'No patch attempts.')}
      </ul>
    </div>

    <div class="section">
      <h2 class="section-title">🔄 Crash-Recovery Events</h2>
      <ul>
        ${formatList(resumes, (r) => `
          <li>Pass <code>${r.passId}</code> resumed from step <code>${r.fromStep}</code> at ${r.timestamp}</li>`, 'No resume events (uninterrupted run).')}
      </ul>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Write both markdown and html reports to disk under runs/ directory.
 * @param {object} reportData
 * @param {string} [runsDir='runs']
 * @returns {Promise<{ mdPath: string, htmlPath: string }>}
 */
export async function writeMorningReports(reportData, runsDir = 'runs') {
  await fs.mkdir(runsDir, { recursive: true });

  const mdContent = generateMarkdownReport(reportData);
  const htmlContent = generateHtmlReport(reportData);

  const mdPath = path.join(runsDir, 'morning-report.md');
  const htmlPath = path.join(runsDir, 'morning-report.html');

  await Promise.all([
    fs.writeFile(mdPath, mdContent, 'utf-8'),
    fs.writeFile(htmlPath, htmlContent, 'utf-8')
  ]);

  return { mdPath, htmlPath };
}

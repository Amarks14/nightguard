# 🛡️ NightGuard

> **Autonomous overnight API security & resilience hardener** built on Omega (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`) for Python FastAPI codebases.

NightGuard autonomously audits local Python FastAPI repositories, isolates defects into clean git branches, applies minimal targeted security fixes and pytest regression tests using headless Tirion sub-agents, and verifies every patch against local test suites and the SonarQube Cloud Quality Gate before issuing a morning report.

---

## 🏛️ Architecture & How It Works

NightGuard combines multi-agent orchestration, deterministic security linters, headless coding agents, and strict quality gates:

```
                          ┌──────────────────────────┐
                          │   Target Repo (FastAPI)  │
                          └─────────────┬────────────┘
                                        │
                                        ▼
                          ┌──────────────────────────┐
                          │     Scout (scanner.mjs)  │
                          │  Bandit + Schemathesis + │
                          │     FastAPI Hygiene      │
                          └─────────────┬────────────┘
                                        │ Findings
                                        ▼
                          ┌──────────────────────────┐
                          │   Omega Triage Agent     │
                          │   (gemini-3.8-flash)     │
                          └─────────────┬────────────┘
                                        │ Prioritized Finding + Context
                                        ▼
                          ┌──────────────────────────┐
                          │  Headless Tirion Worker  │
                          │  (Isolated Git Branch +  │
                          │   Pytest Regression)     │
                          └─────────────┬────────────┘
                                        │ Patch & Tests Diff
                                        ▼
                          ┌──────────────────────────┐
                          │   Gatekeeper Verifier    │
                          │   (Pytest in .venv +     │
                          │  SonarQube Quality Gate) │
                          └─────────────┬────────────┘
                                        │ Gate Verdict
                                        ▼
                          ┌──────────────────────────┐
                          │   Omega Reviewer Agent   │
                          │  (Review diff & verdict) │
                          └─────────────┬────────────┘
                                        │
                                        ▼
                          ┌──────────────────────────┐
                          │  Morning Report (HTML)   │
                          │    & Atomic Checkpoint   │
                          └──────────────────────────┘
```

1. **Scout (`src/scanner.mjs`)**: Deterministic security analysis running Bandit, Schemathesis (if the API is live), and FastAPI AST rules for unhashed passwords, credential leaks, and overly permissive CORS.
2. **Omega Triage Agent (`src/shift.mjs`)**: An Omega agent powered by Google Gemini (`gemini-3.8-flash`) analyzing findings, prioritizing the highest-severity issue, and building a focused remediation plan.
3. **Headless Tirion Worker (`src/tirion-worker.mjs`)**: Creates a branch `nightguard/fix-<id>` and runs `tirion` non-interactively with a bounded context window (+/- 40 lines) to apply a surgical patch and write a `pytest` regression test.
4. **Gatekeeper (`src/gatekeeper.mjs`)**: Two-stage validation ensuring that pytest exits cleanly and the SonarQube Cloud Quality Gate reports status `OK`. Patches are **only** approved if both criteria pass.
5. **Omega Reviewer Agent (`src/shift.mjs`)**: Assesses the generated diff alongside the Gatekeeper verdict to produce a final handover log.
6. **Morning Report (`src/report.mjs`)**: Generates both `runs/morning-report.md` and a clean, zero-dependency, dark-mode single-page HTML dashboard (`runs/morning-report.html`).

---

## 🚀 Setup & Installation

### 1. Prerequisites
- Node.js >= 20 (Node 24 recommended)
- Python 3.10+ with a local `.venv` containing FastAPI, Pytest, and Bandit
- Git installed and configured

### 2. Install Dependencies
```bash
npm install
```

### 3. Environment Configuration
Copy `.env.example` to `.env` and fill in your keys:
```bash
cp .env.example .env
```

```env
GOOGLE_API_KEY=your_gemini_api_key_here
NIGHTGUARD_MODEL=gemini-3.8-flash
SONAR_TOKEN=your_sonarcloud_token_here
SONAR_PROJECT_KEY=Amarks14_nightguard
SONAR_ORGANIZATION=amarks14
TARGET_REPO=./target-repo
TARGET_SERVER_URL=http://127.0.0.1:8000
MAX_LLM_CALLS=250
```

---

## 💻 Usage & Commands

### 🔍 Run Scout Security Scan
Audits the target repo and outputs deduplicated JSON findings:
```bash
npm run scan
```

### 🏁 Start a Single Pass
Runs the complete multi-step autonomous workflow (`scan` -> `triage` -> `patch` -> `verify` -> `review` -> `report`):
```bash
node src/shift.mjs start pass-001 ./target-repo
# or
npm start
```

### 🔄 Resume from Checkpoint (Crash Recovery)
NightGuard writes an atomic checkpoint (`.tmp` + `renameSync`) after every completed step. If interrupted, resume immediately from the next unfinished step without burning tokens repeating completed work:
```bash
node src/shift.mjs resume pass-001
# or
npm run resume
```

### ⚡ Pull-the-Plug Drill Test (`PAUSE_FOR_DRILL=1`)
Test crash recovery safely. NightGuard saves the checkpoint after the `triage` step, logs a drill alert, and pauses for 25 seconds allowing you to kill the process with `Ctrl+C`:
```bash
# In Terminal 1:
PAUSE_FOR_DRILL=1 node src/shift.mjs start drill-01
# (Press Ctrl+C during the 25s pause)

# In Terminal 2:
node src/shift.mjs resume drill-01
```

### 🌙 Run Autonomous Overnight Shift
Runs unattended across a multi-hour window (default: 6.15 hours at 15-minute intervals). It remembers already-processed findings, performs fast differential verifications, retries HTTP 429 rate limits with exponential backoff (10s, 25s, 60s), and continuously refreshes the Morning Report:
```bash
npm run overnight
# or
node src/shift.mjs overnight ./target-repo
```

---

## 📊 Artifacts & Outputs

All shift artifacts are saved in `runs/`:
- **`runs/morning-report.html`**: Zero-dependency dark-mode dashboard showing shift timings, passes, SonarQube Quality Gate status, git commit SHA, patches, and verdicts.
- **`runs/morning-report.md`**: Markdown summary for git commits, PR descriptions, or Slack notifications.
- **`runs/<runId>.checkpoint.json`**: Atomic state checkpoint capturing step completions.
- **`runs/night-shift.jsonl` & `runs/<runId>.jsonl`**: Append-only timestamped audit trail.
- **`runs/shift-summary.json`**: Machine-readable shift summary.

---

## 🛠️ Tools & Credits

- **Tirion (`tirion`)**: Served as the primary autonomous coding agent throughout the design, implementation, and refinement of the NightGuard engine, orchestrating file generation, git branch handling, and verification checks.
- **Google Gemini (`gemini-3.8-flash`)**: Backs the Omega Triage and Reviewer agents for high-speed, cost-effective autonomous decision-making and architecture planning.
- **Future AGI Omega (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`)**: Provides the multi-agent framework, model abstraction, and durable workflows.
- **SonarQube Cloud**: Enforces strict code quality, zero hardcoded secrets, low cognitive complexity, and quality gate standards.

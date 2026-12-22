<div align="center">

<img src="static/ui/src/assets/brand/iris-bevel-mark.svg" alt="TraceRivet Iris Bevel logo" width="88">

# TraceRivet

**Trace the lot. Verify the evidence. Decide with confidence.**

Evidence-driven automotive recall investigation, built inside Jira for Atlassian Codegeist 2026.

[![Atlassian Forge](https://img.shields.io/badge/Atlassian-Forge-0052CC)](https://developer.atlassian.com/platform/forge/)
[![Jira](https://img.shields.io/badge/Jira-Cloud-0052CC)](https://www.atlassian.com/software/jira)
[![Rovo](https://img.shields.io/badge/Rovo-Native%20Agent-401E50)](#rovo-analyst)
[![Demo data](https://img.shields.io/badge/Data-Synthetic%20v1-FA859B)](#the-demonstration)

[**Judge setup**](docs/JUDGE_SETUP.md) · [Demo walkthrough](docs/DEMO.md) · [Architecture](docs/ARCHITECTURE.md) · [Verification](docs/Phase10A.md)

</div>

## Why TraceRivet?

When a supplier rejects a component lot, manufacturers must determine which finished units might contain it, where those units are now, and which records justify the decision. Physical consumption evidence, Jira defects and engineering approvals often tell different parts of that story.

TraceRivet brings those records into one investigation workspace. It distinguishes **confirmed exposure**, **potential exposure**, and **exclusion from the investigated lot**. It shows what evidence could resolve uncertainty and lets a reviewer evaluate the consequences before committing a decision.

> **An approved substitution is not proof that an alternate component was installed.** Missing physical evidence remains uncertainty, not an automatic exclusion.

![TraceRivet investigation dashboard showing the baseline precautionary scope, exposure distribution, finished batches and evidence navigator](docs/screenshots/phase9/local-overview-1440.png)

*Product preview at desktop width, using the synthetic fixture and mocked services. See the linked live development captures below for installed-app evidence.*

## The demonstration

Investigate supplier `S1`, part `BC-BOLT`, supplier lot `4471`, dataset `v1`. The independent register contains **2,400 synthetic finished units**.

| Finished batch | Exposure at baseline | Units | Shipped | Warehouse |
|---|---|---:|---:|---:|
| B-201 | Confirmed | 840 | 520 | 320 |
| B-202 | Potential | 160 | 60 | 100 |
| B-203 | Excluded | 1,400 | 900 | 500 |

B-202 has an unresolved consumption record. Evidence Navigator identifies `EC-001`, spanning 160 potentially exposed units, including 60 shipped. ScopeLab previews the two permitted physical-evidence outcomes.

| Metric | Baseline | Target lot verified (REC-103-A) | Alternate lot verified (REC-103-B) |
|---|---:|---:|---:|
| Registered units | 2,400 | 2,400 | 2,400 |
| Confirmed | 840 | 1,000 | 840 |
| Potential | 160 | 0 | 0 |
| Excluded | 1,400 | 1,400 | 1,560 |
| **Precautionary scope** | **1,000** | **1,000** | **840** |
| In-scope shipped / warehouse | 580 / 420 | 580 / 420 | 520 / 320 |

The alternate-lot outcome reduces the simulated precautionary scope by **16%**, while keeping all 840 confirmed units in scope. In development, a reviewer recorded this verified synthetic outcome as revision 2; revision 1 remains read-only. Simulating an outcome does not save it.

**Data transparency:** Physical manufacturing data are synthetic. Configured Jira and Confluence records are real records on the test site, populated with synthetic documentary context. No real manufacturer or recall population is analysed. Exclusion from exposure to this specific lot does not certify product safety.

## Core workflow

| Capability | What it does |
|---|---|
| Investigation | Classifies exposure at unit level and separates shipped, warehouse and unknown locations. |
| Trace & evidence | Follows manufacturing provenance and accessible Jira and Confluence records. |
| Evidence Navigator | Ranks unresolved evidence gaps by the number of units whose classifications could change, then shipped impact. |
| ScopeLab | Compares modelled outcomes without writing changes or permitting Jira actions during simulation. |
| Jira actions | Previews an evidence request or containment review; a human confirms before issue creation. |
| Decision history | Preserves immutable saved revisions, recorded reasons and source versions; eligible reviewers commit verified evidence. |

<table>
<tr>
<td width="50%"><a href="docs/screenshots/phase8/02-b202-trace.png"><img src="docs/screenshots/phase8/02-b202-trace.png" alt="B-202 evidence trace in the installed development application"></a><br><b>Trace &amp; evidence</b> — development capture</td>
<td width="50%"><a href="docs/screenshots/phase8/03-scopelab-rec103b.png"><img src="docs/screenshots/phase8/03-scopelab-rec103b.png" alt="ScopeLab alternate lot simulation in the installed development application"></a><br><b>ScopeLab</b> — development capture</td>
</tr>
</table>

[Decision history preview](docs/screenshots/phase9/local-history-1024.png) · [Jira action capture](docs/screenshots/phase8/05-jira-action-existing.png)

## Rovo Analyst

Native **TraceRivet Analyst** explains saved investigations and hypothetical outcomes through three read-only Rovo actions:

- Explain investigation scope and location breakdown.
- Explain a selected batch's trace, evidence and reason codes.
- Compare admissible hypothetical outcomes for an evidence gap.

The deterministic TypeScript engine owns classifications and calculations. Rovo explains the returned evidence, does not create issues or commit evidence, and cannot authorize a change.

[![Native Rovo Analyst explaining saved scope on the development site](docs/screenshots/phase8/04-rovo-agent-scope.png)](docs/screenshots/phase8/04-rovo-agent-scope.png)

*Historical native Rovo capture from the development environment. Rovo must be activated on the installation's site; the dashboard works without it.* [Historical revision comparison](docs/screenshots/phase8/06-rovo-historical-revision.png).

## Try TraceRivet

### Judges and reviewers

1. Use the production installation link supplied in our Codegeist submission. Sign in as an administrator of a Jira Cloud site.
2. Install TraceRivet on Jira; optionally connect Confluence on that site.
3. Follow the **[judge installation and configuration guide](docs/JUDGE_SETUP.md)**, including [exact synthetic evidence templates](docs/judge-sources/).
4. Open **Jira → Apps → TraceRivet** and investigate the tuple above.
5. Compare the two ScopeLab outcomes. Reset the simulation before attempting any authorized write.

The developer must enable the administrator-reviewer opt-in in the production environment. Fresh setup requires global **Administer Jira** permission (separate from site installation permission); legacy configurations remain allowlist-only. See the guide for the full prerequisites, optional Rovo activation, and acceptance checklist.

### Local, no-write preview

Requirements: Node.js 24, npm 11 and the committed lockfiles.

```bash
npm ci
npm --prefix static/ui ci
npm --prefix static/ui run dev
```

Open `/dev-preview.html` at the Vite origin, then choose **Investigate**. Append `?mode=setup` for the setup layout. The local harness uses the real synthetic fixture with mocked adapters, and cannot establish live Jira, Confluence or Rovo connectivity.

## Architecture

```mermaid
flowchart LR
    UI[React Custom UI] --> R[Forge resolvers]
    UI --> A[Native Rovo Analyst]
    A -->|Three read-only actions| R
    R --> E[Deterministic TypeScript engine]
    R --> K[(Installation-scoped KVS)]
    R -->|As user| J[Jira]
    R -->|As user; optional| C[Confluence]
```

| Layer | Technology |
|---|---|
| Interface | React, TypeScript, Vite, Forge Custom UI |
| Evidence engine | TypeScript, deterministic unit-level classification and simulation |
| Backend | Atlassian Forge, Node.js 24, typed resolvers, Zod |
| Persistence | Forge KVS, immutable revisions and action reservations |
| Context and AI | Jira Cloud, Confluence Cloud (optional), native Rovo |

Read the [architecture](docs/ARCHITECTURE.md) and [deployment guide](docs/DEPLOYMENT.md) for details. Product calls use the invoking user's permissions and installation boundaries; no external AI provider or autonomous disposition is involved.

## Verification

The Phase 10A engineering report records **441 backend + 57 frontend tests passing**, with TypeScript, production UI build, Forge lint, deterministic exports and whitespace checks also passing. These are the recorded release checks, not a new CI run.

```bash
npm run check
npm test
npm --prefix static/ui test
npm run build:ui
forge lint
node test/export.mjs
git diff --exit-code -- examples
git diff --check
```

See [Phase 9 release evidence](docs/Phase9.md), [Phase 10A reviewer-policy verification](docs/Phase10A.md) and the [judge acceptance checklist](docs/JUDGE_SETUP.md#13-acceptance-checklist). Live checks and historical captures are distinguished from local tests.

## Project navigation

| Resource | Location |
|---|---|
| Judge installation and templates | [docs/JUDGE_SETUP.md](docs/JUDGE_SETUP.md) |
| Demo walkthrough | [docs/DEMO.md](docs/DEMO.md) |
| System architecture | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Deployment and recovery | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Verification evidence | [docs/Phase10A.md](docs/Phase10A.md) |
| Engine | [src/engine](src/engine/) |
| Forge platform and Rovo | [src/platform](src/platform/) |
| Interface | [static/ui](static/ui/) |

## Team

Built for **Atlassian Codegeist 2026** by Hrishi (Forge and integration), Mayukh (engine and fixtures), Soham (dashboard and UI) and Sahil (presentation).

The repository does not declare a project license; bundled fonts retain their [individual license notices](static/ui/public/licenses/). [Privacy policy](https://gist.github.com/hrishi25-spec/8dbc2627fb5c8b02d7abeef1d9591d4b).

---

<div align="center">

**TraceRivet — Trace the lot. Verify the evidence. Decide with confidence.**

</div>

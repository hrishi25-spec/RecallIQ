<img src="static/ui/src/assets/brand/iris-bevel-horizontal.svg" alt="TraceRivet" width="280">

# TraceRivet

**Automotive recall investigation in Jira** · Iris Bevel · Atlassian Codegeist 2026 project

A supplier rejects a lot of brake-caliper bolts. An approved deviation allows another lot, but which bolts actually went into finished units? TraceRivet connects consumption records to batches and destinations, shows where the evidence runs out and records how a reviewer resolved the uncertainty.

[Run the demo](docs/DEMO.md) · [Architecture](docs/ARCHITECTURE.md) · [Deployment](docs/DEPLOYMENT.md) · [Verification](docs/Phase9.md) · [Handoff](docs/SUBMISSION_CHECKLIST.md)

## One investigation, two saved decisions

The synthetic S1 / BC-BOLT / 4471 investigation covers 2,400 registered units. For B-202, provisional PR-103 left 160 units uncertain, including 60 already shipped. Verified synthetic consumption record REC-103-B established use of the alternate lot.

| Saved revision | Confirmed | Potential | Excluded | Precautionary scope | In scope shipped / warehouse |
|---|---:|---:|---:|---:|---:|
| 1 · archived | 840 | 160 | 1,400 | 1,000 | 580 / 420 |
| 2 · current | 840 | 0 | 1,560 | 840 | 520 / 320 |

**Precautionary scope fell 16%** relative to the original 1,000. The confirmed population stayed the same. All physical data are synthetic. Exclusion applies only to the investigated lot and provides no product safety certification. The example makes no claim about real recalls or savings.

![Local dashboard with synthetic revision 1, scope distribution, batch table and Evidence Navigator](docs/screenshots/phase9/local-overview-1440.png)

*Chromium, 1440 px, local preview with mock services and an illustrative ID. The development site already opens at revision 2.* See the [local history comparison](docs/screenshots/phase9/local-history-1024.png) and [earlier live B-202 trace](docs/screenshots/phase8/02-b202-trace.png).

## How the work moves through TraceRivet

1. Investigate a supplier, part, lot and dataset. Inspect the shipped and warehouse counts, then follow a batch to its physical trace and accessible Jira and Confluence context.
2. Evidence Navigator ranks gaps by how many decisions could change. ScopeLab compares permitted findings on a copy. A simulation disables Jira actions and evidence commits in the UI.
3. Preview an evidence request or containment review. A human confirms the exact Jira action. A configured reviewer can separately record verified evidence with a reason, creating an immutable revision.
4. Ask **TraceRivet Analyst** to explain scope, a batch or hypothetical outcomes. Native Rovo reads saved results. The deterministic TypeScript engine owns classification, ranking and simulation.

React Custom UI calls typed Forge resolvers. Forge validates identity, permissions and saved records, uses installation-scoped KVS and calls Atlassian products as the invoking user. Jira is required. Optional Confluence provides documentary context. Only configured, readable records contribute live context. Missing coverage is reported. No external model provider or autonomous disposition is involved.

## Run locally

Use Node.js 24, npm 11 and the committed lockfiles. Run from the repository root.

```sh
npm ci
npm --prefix static/ui ci
npm run check
npm test
npm --prefix static/ui test
npm run build:ui
node test/export.mjs
git diff --exit-code -- examples
git diff --check
npm --prefix static/ui run dev
```

Open `/dev-preview.html` at the printed Vite origin and click **Investigate**. Use `?mode=setup` for first-run layout. This harness uses the real fixture and mocked adapters. It cannot verify native Rovo or the installed workspace. The production entry is `static/ui/index.html`. Generated examples are deterministic references and should never be edited by hand.

## Installation and limitations

Use the existing registered app, run `forge lint` after building, and follow the [development runbook](docs/DEPLOYMENT.md) for deployment, product connections, reviewer allowlisting and mappings. Do not reinitialize the demonstration installation. Existing reservations depend on legacy RecallIQ Jira wording and correlation labels.

The bounded v1 scenario has one required bolt position. Contextual approvals cannot establish physical installation. Access depends on current grants. Integrity checks detect corruption, and ambiguous Jira results may require human reconciliation. [Phase 9](docs/Phase9.md) distinguishes automated checks, historical evidence and outstanding live checks.

## Team and licensing

Project responsibilities from the [team brief](docs/PRD.md) and [slides brief](docs/Slides.md) are Hrishi (Forge and integration), Mayukh (engine and fixtures), Soham (dashboard and UI) and Sahil (presentation).

The repository declares no project license. The bundled fonts retain their [individual license notices](static/ui/public/licenses/).

# TraceRivet Phase 9 · Recovery and release verification

20 December 2026 · `feature/release-polish` · `develop` and HEAD `957ad9354f3cfba672e4651ca00b58ae19522511`

**Verdict — Ready for a development demonstration with the documented fallbacks.** Development 2.11.0 deployed successfully. The existing installation is up to date. All 469 automated cases passed. Authenticated Jira UI and native Rovo acceptance on this build remain pending. No known Critical or Important in-project defect remains. This report does not authorize publication or submission.

## Recovery matrix

At takeover, the branch matched the requested base with zero additional commits, 13 modified tracked files, one untracked copy test and an empty index diff. OpenCode left seven before and sixteen after images under the ignored Playwright workspace. The preview logs and screenshots established prior local work. They did not establish authenticated acceptance. No Phase 9 report, deliverable screenshots, review archive or complete verification log was present. The README described Phase 4. Earlier phase notes and examples supplied the integration and demonstration baseline.

| Requirement | OpenCode state at takeover | Final evidence or limitation |
|---|---|---|
| Branch, app identity, engine, contracts, storage and Phase 8 fixes | Complete and verified | Compared with develop, canonical ordering and runtime metadata regressions pass |
| F-01 form | Implemented but unverified | Retained grid, fixed heading sizing and verified matrix |
| F-02 identifier and copy | Implemented but unverified | Success, denial, copy fallback focus, archive and head tested |
| F-03 native launch | Partially implemented | Successful close retained, corrected history target, pending launch race and error focus |
| F-04 embedded layout | Partially implemented | Fixed history and simulation overflow, navigation and narrow cards |
| F-05 design, warnings and brand | Partially implemented | Preserved assets, fonts, tokens and exposure distinctions. Removed phase footer |
| Legacy Jira compatibility | Partially implemented | Pinned historical reservation regression and read-only RIQ-5 check |
| Rovo security and failure coverage | Partially implemented | Extended forged metadata tests, read-only and historical outcome checks |
| Phase 9 regression run and production audit | Not started in retained evidence | All requested checks rerun |
| Demo state | Complete and verified in Phase 8 | Left intact. RIQ-5 independently read. KVS state drawn from Phase 8 |
| Repeatable demo, README, architecture, runbook and checklist | Not started | All supplied |
| Development deployment | Implemented but unverified | Found a successful post-Phase 8 deployment. New source changes required 2.11.0 |
| Authenticated UI, native Rovo, restricted and untrusted-document checks | Blocked | Operator steps in [acceptance checklist](SUBMISSION_CHECKLIST.md) |
| Independent review, report and sanitized review package | Not started | Completed with tracked and untracked changes |

## Corrections and root causes

**F-01.** The old flex row let compact labels shrink to 112 px while their internal grid tracks and inputs retained intrinsic minimum widths. An input could extend beyond its label. The 8 px gap then failed to protect a 3 px outline with 2 px offset. Global border-box sizing was already present. OpenCode added a size container, equal grid tracks, 12 px gaps and input width bounds. Its 420 px flex basis became a vertical allocation in stacked headers. At 900 px the 61 px form occupied 420 px, and at 1440 px it still rendered two columns. Codex made the header wrap in the row direction, constrained inner tracks and kept the button in the grid. Labels remain native and tab order follows the DOM.

**F-02.** Retained OpenCode's snapshot-derived reference and polite feedback. The fallback restores focus when the temporary textarea takes it. Denied copy leaves selectable text and distinct failure feedback. The ID resets with the investigation. History shows the selected revision and identifies the current head.

**F-03.** OpenCode closed the launcher on bridge success. Its context still used the canonical snapshot regardless of selection. History detail and launch now share the same selected snapshot. Other views use the canonical head. A pending request survives Escape and reopening across both shell triggers. The old completion cannot close the newly opened modal. A failed launch keeps the error and focuses Retry. Rechecking availability restores the launch control. The focus trap handles removed or disabled controls.

**F-04.** The simulation delta and history comparison tables lacked bounded wrappers. Local page overflow reached 63 px at 360, 97 px at 1024 and 31 px at 1440. Both tables now scroll in keyboard-focusable regions. A compact ScopeLab card now responds to its own width. Sidebar scrolling, wrapping location totals, mobile navigation and modal containment keep controls reachable. An earlier local run with one revision missed the comparison table. The final local test supplied two engine-generated revisions through the preview client.

**F-05.** Customer-facing errors, warnings and setup wording use TraceRivet. Iris Bevel SVGs, Space Grotesk, Inter, DM Mono and the four exposure and simulation treatments remain unchanged. The synthetic and lot-specific notices, partial coverage warnings, historical state, temporary simulation markers and pending or unknown action paths remain visible where applicable.

## Responsive verification

Local Chromium, 820 px viewport height, Playwright and the real React components with the development preview's mock services. The app viewport simulates available Forge space. The sidebar consumes width above 960 px. A second measurement assigned the listed widths directly to the form container to isolate its breakpoints. Columns count fields only. The button spans a separate row below four columns.

| Width px | Actual form px in app | Field columns in app | Columns at exact form width | Focus, spacing, long input and views | Page overflow |
|---:|---:|---:|---:|---|---:|
| 360 | 332 | 1 | 1 | Pass | 0 px |
| 480 | 452 | 2 | 2 | Pass | 0 px |
| 640 | 612 | 2 | 2 | Pass | 0 px |
| 768 | 740 | 2 | 4 | Pass | 0 px |
| 900 | 872 | 4 | 4 | Pass | 0 px |
| 1024 | 792 | 4 | 4 | Pass | 0 px |
| 1440 | 776 | 4 | 4 | Pass | 0 px |

Extra checks at 961 and 1151 px passed. Checks included unfocused bounds, tab order and focus on all five controls with 150-character values, visible copy success, navigation, scope, distribution, batch selection, Evidence Navigator, trace, ScopeLab simulation, archived and current history, launcher unavailable state, Jira project entry and preview, and setup. The test checked document width and unbounded content, excluding intentional scrollers and the decorative rotated hero border. The comparison region scrolled when needed. Actual simultaneous Jira navigation and native Rovo remain unverified.

**Local Phase 9 captures** · [Wide](screenshots/phase9/local-overview-1440.png) · [Focused long lot and copy feedback](screenshots/phase9/local-focus-640.png) · [Narrow](screenshots/phase9/local-overview-360.png) · [Two-revision history](screenshots/phase9/local-history-1024.png). The ID is the preview fixture's ID. The mock source badges do not attest to live services.

## Compatibility and security

- Retained the registered app, `recalliq-investigation`, `tracerivet-analyst`, scope list, KVS keys, action labels, correlation and Jira rendering. Historical summaries, labels and the digest of projected ADF must agree with the permanent claim. Rebranding generated actions would require a versioned compatibility path. The cosmetic change is deferred for both action types.
- The legacy regression pins the exact Phase 8 fixture summary, labels and description digest. A fake Jira create succeeds remotely then times out. After revision 2 and preview expiry, reconciliation finds the existing issue. The create counter remains **one**. No live action was confirmed. A separate read-only Jira connector check verified RIQ-5, its RecallIQ summary, evidence label, investigation ID, revision 1 and EC-001. The check required no live reconciliation.
- The UI previously rendered the raw revision actor. Codex restricted the wire snapshot to null or a reviewer marker and displays role text. An automated assertion retains the original audit identity in the stored record. No historical record or shared type changed.
- Exactly three GET actions remain. Runtime principal and SDK installation are authoritative. Declared inputs are bounded. Payload context is ignored for authorization and undeclared metadata is stripped. Forged account, principal, installation, reviewer and project fields cannot bypass anonymous or denied calls across all three actions. Valid `orgId` is accepted. Foreign installation and corrupted records fail closed.
- Regression coverage includes stale writes, concurrent claims, network uncertainty, KVS key reordering, malicious source text, simulation isolation, Rovo availability, no KVS writes or Jira creates from Rovo, and exact historical simulation after revision 2. There is no app-identity fallback. KVS and Jira remain separate systems. Ambiguous results can require manual review.

## Regression results

| Command or check | Final result |
|---|---|
| `npm run check` | Passed |
| `npm test` | Passed, 29 test files, 414 cases vs 413 in Phase 8 |
| `npm --prefix static/ui test` | Passed, 4 test files, 55 cases vs 49 in Phase 8 |
| `npm run build:ui` | Passed, TypeScript and relative Vite production bundle |
| `forge lint` | No issues. An early timeout cleared on retry. Final standalone and deploy lint passed |
| `node test/export.mjs` | All four examples identical to develop |
| `git diff --check` | Clean |
| Production bundle | Single production HTML entry, no preview page, mock client markers, demo investigation IDs or temporary app diagnostics |

Node 24 reported file totals in isolated npm runs. Additional runs with `node --import ./test/register.mjs --test --test-isolation=none test/*.test.mjs` in each package produced individual counts with zero failed, skipped or cancelled. An interrupted additional count run was repeated successfully. The existing test helper emits a React act deprecation warning. The bundled iframe dependency contains its own conditional logger. Application source contains no console calls or debugger statements. Dependencies were already installed. No lockfile updates were needed.

## Documentation and demonstration

Replaced the Phase 4 README. Preserved the original mixed-case architecture document byte-for-byte as [Phase4-Architecture.md](Phase4-Architecture.md) to avoid a case-only path collision. The [current architecture](ARCHITECTURE.md) covers trusted boundaries and revision flow. The [runbook](DEPLOYMENT.md) separates existing and fresh installation. The [demo](DEMO.md) includes two timed scripts, prompts, judge questions and fallbacks. The [checklist](SUBMISSION_CHECKLIST.md) separates engineering evidence, human work and official rule verification.

Reopen S1 / BC-BOLT / 4471 / v1, `INV-53a9dfd7aaca29d5`. Start at head 2, inspect archived revision 1, show the Phase 8 trace and simulation, open RIQ-5 directly and request the native historical comparison. Return to revision 2 for the comparison table. In the saved synthetic scenario, 840 confirmed stayed confirmed. REC-103-B resolved the 160 potential units in B-202. Excluded rose from 1,400 to 1,560. In-scope shipped fell from 580 to 520 and warehouse from 420 to 320. Scope fell from 1,000 to 840, a **16% reduction** relative to 1,000. Registered population remained 2,400. No real-world outcome or savings is implied.

## Deployment and outstanding checks

- Phase 8 documented development 2.9.0. At recovery the list showed a later successful deployment at 10:17:06 UTC on 20 December. The list reported major version 2 only. The recovered inputs differed from the final build.
- Ran `forge deploy -e development` once for the finalized implementation. The CLI confirmed **2.11.0**. `forge deploy list` showed success at **2026-12-20 14:43:36 UTC** under `default`. `forge install list` confirmed development, major 2, up to date at `one-atlas-pfus.atlassian.net` with required Jira and connected Confluence.
- No registration, installation upgrade, environment or permission changes, setup, new investigation, storage edits, Jira or Confluence writes, evidence commits or submission. The product console's legacy app name is preserved.
- Phase 8 historical evidence includes [B-202](screenshots/phase8/02-b202-trace.png), [ScopeLab](screenshots/phase8/03-scopelab-rec103b.png), [RIQ-5](screenshots/phase8/05-jira-action-existing.png) and [native comparison](screenshots/phase8/06-rovo-historical-revision.png). These predate the fixes. No Phase 9 live screenshot is claimed.
- The paired browser was offline, the Playwright profile was occupied and the headed browser had no display. The authenticated UI, embedded clipboard, native launch and model replies, reduced width with both panels open, current KVS head, restricted-account behavior, untrusted-document handling and actual service unavailability remain pending on this build. No approved restricted browser session or synthetic injection document was available. Live races and failure injection were deliberately excluded. Follow the [operator checks](SUBMISSION_CHECKLIST.md) using existing access. Separate fresh-site testing requires approval.

## Independent final review

### Standards

No Critical findings. Two Important findings were resolved. Added a runnable check for Tab and Shift+Tab when the dialog has focus and corrected the comparison instructions. Three Minor observations were addressed through clipboard mock cleanup, a single shared history selection and documentation of the reviewer marker. The original planning prompts retain their historical paths.

### Spec

No Critical findings. The Important duplicate launch across dialog lifetimes was fixed by sharing pending state and testing Escape, reopen and late completion. Both Minor findings were resolved. Revision 2 shows the comparison table and Retry receives focus after rejection. The standards and spec reviews both identified the checklist wording. The full diff and untracked deliverables were reviewed against the request.

## Changed files and final Git status

The working branch remains `feature/release-polish` at `957ad93`, equal to `develop`. The index is unchanged. The deletion entry below is the original path of the preserved Phase 4 file. No stage, commit, push or merge occurred.

```text
## feature/release-polish
 M README.md
 D docs/Architecture.md
 M src/platform/actions.ts
 M src/platform/auth.ts
 M src/platform/evidence.ts
 M src/platform/reply.ts
 M src/platform/resolvers.ts
 M static/ui/src/App.tsx
 M static/ui/src/components/History.tsx
 M static/ui/src/components/RovoDialog.tsx
 M static/ui/src/components/ScopeLab.tsx
 M static/ui/src/components/common.tsx
 M static/ui/src/styles/app.css
 M static/ui/test/app.test.mjs
 M static/ui/test/rovo.test.mjs
 M test/actions.test.mjs
 M test/investigation.test.mjs
 M test/resolvers.test.mjs
 M test/rovo.test.mjs
?? docs/ARCHITECTURE.md
?? docs/DEMO.md
?? docs/DEPLOYMENT.md
?? docs/Phase4-Architecture.md
?? docs/Phase9.md
?? docs/SUBMISSION_CHECKLIST.md
?? docs/screenshots/phase9/local-focus-640.png
?? docs/screenshots/phase9/local-history-1024.png
?? docs/screenshots/phase9/local-overview-1440.png
?? docs/screenshots/phase9/local-overview-360.png
?? static/ui/test/common.test.mjs
```

The review package at `~/TraceRivet_Phase9_review.tar.gz` includes the changed files, combined diff, selected screenshots, checklist, sanitized logs and local browser check. It excludes dependencies, production bundles, environment files and private session data.

## Independent recovery rerun

After the Codex session ended, the recovered tree was rerun independently on 20 December 2026. `npm run check`, `npm test` (414/414), `npm --prefix static/ui test` (55/55), `npm run build:ui`, `forge lint`, `node test/export.mjs` with unchanged examples and `git diff --check` all passed. `forge deploy list` confirmed the latest successful development deployment at 2026-12-20T14:43:36Z, and `forge install list` confirmed the existing site installation is up to date with Jira and Confluence connected. A fresh local Chromium pass over the real components at 360–1440 px with 150-character values found no overlapping controls, a 12 px minimum same-row gap and no document-level horizontal overflow on Investigation, Trace & evidence, ScopeLab or Decision history; the Jira action dialog fitted inside a 360 px viewport. The review package was regenerated at `~/TraceRivet_Phase9_review.tar.gz`. Authenticated Jira UI and native Rovo acceptance remain pending as listed above.

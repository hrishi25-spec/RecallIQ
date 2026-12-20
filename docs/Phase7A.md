# TraceRivet Phase 7A - Investigation dashboard

Product **TraceRivet**, identity **Iris Bevel**, simulation workspace **ScopeLab**,
assistant **TraceRivet Analyst**. Branch `feature/ui` at `681b8d7`, synchronized
with `origin/develop` (`origin/develop` is an ancestor). Working tree was clean
at preflight.

## 1. Implementation summary

The placeholder RecallIQ preview was replaced with a production React 18 +
TypeScript dashboard wired to all nine Phase 6D resolver contracts. No backend,
engine, fixture, oracle, shared contract, permission scope, Forge app id,
module key or resolver name changed. The manifest's customer-visible global
page title changed from RecallIQ to TraceRivet; `manifest.template.yml` matches.

## 2. Brand and design fidelity

- Master SVGs were copied byte-for-byte (SHA-256 verified identical to the
  handoff masters) into `static/ui/src/assets/brand/`; the mark is also the
  favicon in `static/ui/public/`.
- Local fonts (Space Grotesk 700, Inter 400/700, DM Mono 400) are bundled with
  their SIL OFL notices. No CDN, remote font or runtime download exists.
- Central tokens live in `static/ui/src/styles/tokens.css` using the approved
  palette and geometry. Exposure colours are separate from brand purple/pink.
- The approved light enterprise layout is preserved: sidebar and workspace,
  compact top bar, investigator controls, purple scope hero, segmented
  distribution, finished-batch table, evidence navigator, trace, ScopeLab and
  history.
- Exposure is conveyed by text labels, markers (◆/▲/▬), counts and different
  fill patterns as well as colour. Contrast ratios were computed for every
  approved foreground/background pair (all >= 4.5:1; the lowest is the footer
  at 4.54:1).

Meaningful deviations, all forced by the current contract or usability:

- The `Batch` contract has no assembly id, so batch rows show the batch id and
  its precautionary-scope count instead of inventing `A-102`.
- Trace edges are grouped by source record and unit range; a 160-unit batch
  otherwise produced 160 identical diagram rows. The keyboard-readable table
  carries every group.
- The history comparison table is derived client-side from immutable returned
  counts for display only; no client value is used as authority.
- The Jira action dialog asks for the configured project key when it has not
  been remembered in this browser. The frozen `Action` contract requires it
  and the backend re-validates it against the installation configuration.

## 3. Workflow behaviour

### A. Investigation overview

Supplier, part, lot and dataset controls submit the strict `investigate`
payload. Results show the investigation id, saved revision, C/U/X totals,
shipped/warehouse/unknown breakdown, registered population from the reply,
precautionary scope (C+U), a distribution bar, original and filtered batch
totals, exposure/location/text filters and selectable batch rows. Leading zeros
are preserved (no numeric parsing of lot ids). Failed lookups clear stale data
for INVALID_INPUT, UNKNOWN_LOT, AMBIGUOUS and FORBIDDEN.

### B. Trace and evidence

`explain` is called for the exact investigation, revision and batch. The view
shows grouped physical edges with unit ranges, disputed markers in text, batch
destinations, grouped defect/SOP/deviation/change/physical sources with mode,
record id, version, status, approval and effective window, explicit "Not
provided" fields, reason codes and candidate records. Only backend-returned
sources are shown; links render only for absolute http(s) URLs without
credentials. The negative control BC-BOLT-2 never matches BC-BOLT.

### C. Evidence Navigator

Gaps are rendered in server order with id, batch, question, nullable impact,
shipped impact, required record, responsible team and modelled outcomes. There
is no frontend score or re-ranking.

### D. ScopeLab

`simulate` is the only source of hypothetical counts. The saved snapshot stays
in separate state, the simulation banner is persistent, changed units and scope
delta come from the server diff, and Reset discards the hypothesis and restores
the saved snapshot. Evidence requests and containment reviews are disabled
while a simulation is active. Stale async responses are discarded by a
monotonic request ticket.

### E. History and verified evidence

`history` reopens immutable revisions newest first, with actor, reason,
timestamp, rule version, visible source versions and counts. Archived revisions
are read-only. The reviewer-only commit form requires a canonical candidate,
the current head's expected revision, a non-empty reason and explicit
confirmation; it calls `commitEvidence` and refreshes the head. Stale failures
are reported and never resubmitted automatically.

### F. Jira actions

`previewAction` produces the server summary/body and an opaque token bound to
the caller, installation, action and revision. The dialog shows the action,
subject, revision, project and payload before explicit confirmation. Cancel
performs no create. `createAction` is called once with the exact action,
preview id and `confirmed: true`. `created`/`existing` show only the verified
key and trusted-site link; `pending`/`unknown` show the real correlation id and
a manual "Reconcile now" control. No automatic retry loop exists.

### G. Setup and recovery

`status` and `setupDemo` drive first-run setup with the current `Config`
fields. No project or source id is invented. The UI renders loading, empty,
invalid/unknown/ambiguous, forbidden, incomplete, stale, partial/unavailable,
integrity and uncertain-write states with the stable code, recovery text and
request id where returned. There is no automatic fixture fallback.

## 4. Forge boundary

`@forge/bridge` is imported only by `static/ui/src/main.tsx`. `App` receives an
injected typed client; the bridge adapter validates the reply envelope and
unwraps the legacy `{body}` shape. The backend keeps `asUser` access and its
existing authorization. No new scopes or manifest capabilities were added.

## 5. Rovo boundary

No real Rovo integration exists in this checkout. The TraceRivet Analyst entry
point opens an explicitly labelled pending dialog and never fabricates an agent
answer or imitates a live service.

## 6. Rovo Phase 7B handoff

1. Confirm the installed Forge/Rovo capability and the documented invocation
   mechanism for this app; no API may be invented.
2. Add the agent module/configuration only if the current manifest reference
   supports it, with least-privilege scopes.
3. Route read-only explanation intents through the same engine projections the
   dashboard consumes; never give the agent write authority over exposure,
   evidence, revisions or Jira actions.
4. Verify against live Rovo, record the exact app/site configuration and keep
   the pending state as the fallback when the agent is unavailable.
5. Add tests for unavailable, partial and grounded responses; keep the
   "no fabricated response" rule.

## 7. Test coverage and actual results

UI regression suite (`npm --prefix static/ui test`, native Node + jsdom +
test-only esbuild loader):

- model: count derivation, location totals, scope, shares, batch filters,
  source grouping, URL validation, trace-node parsing, diff display, latest
  request guard, failure clearing.
- App: real engine snapshot overview, first-run setup, slow older investigation
  cannot overwrite a newer one, forbidden results clear prior data, ScopeLab
  isolation and reset, discarded in-flight simulation cannot reappear, history
  and reviewer gating, non-reviewer form absence, Jira preview cancel/confirm,
  single-flight confirmation, pending/unknown correlation and manual
  reconcile, expired-preview refresh, trace warnings, trace sources and
  negative control, Rovo pending dialog, modal focus trap/Escape/restoration,
  stale evidence commit reporting plus authoritative head refresh, successful
  evidence commit, and the error boundary.

Results:

- `npm run check`: pass
- `npm test` (backend): **399 tests, 399 pass, 0 fail**. The Phase 7A prompt
  expected 355; the actual checkout has 399. No backend test file was changed
  by this task and every test passes; the discrepancy is reported rather than
  assumed away.
- `npm --prefix static/ui test`: **42 tests, 42 pass, 0 fail**
- `npm run build:ui`: pass (Vite 7.3.8, 261 modules)
- `forge lint` (Forge 16.2.0): no issues
- `node test/export.mjs`: no example diff
- `git diff --check`: clean
- Local Forge bundler proof: the installed `@forge/bundler` webpack config with
  the Node runtime settings compiled the backend locally:
  `hasErrors=false hasWarnings=false`. `forge build` was not run because this
  CLI uploads a build artifact.

No live Forge/Jira/Confluence/Rovo verification was performed. The browser
screenshots use the dev-only mocked client and are labelled as such.

## 8. Review findings and fixes

An independent whole-branch review was run against the Phase 7A prompt, the
approved references and the backend invariants. It raised 3 important and 12
minor findings. Resolution:

- **Important - discarded simulation could reappear.** `simulate` now uses its
  own monotonic ticket; Reset, gap change, batch change and view change
  invalidate it (and clear the pending busy state). Covered by a regression.
- **Important - stale head after `STALE_REVISION`.** History derives the head
  from the newest saved revision, and a stale commit triggers an authoritative
  `investigate` refresh plus history reload. Covered by a regression.
- **Important - expired preview could not be refreshed.** The action dialog
  now offers "Refresh preview" for the unchanged action, and keeps that path
  available after a preview failure or a pending/unknown result. The Phase 6D
  backend still requires the named revision to be the current head, so a fresh
  preview for an action whose revision has advanced remains unsupported; the
  correlation id is still shown and the limitation is documented.
- Missing `.tr-row` rules: added, restoring identifier spacing throughout.
- History reply for a previous investigation: investigating a new lot now
  invalidates the pending history ticket and clears its list.
- Frontend "RecallIQ" copy: replaced with TraceRivet in UI-owned strings.
  Backend-supplied recovery text remains as the backend sends it.
- Invalid `role="list"`: removed from the gap tabs.
- Modal focus theft: the focus effect runs once on mount, with the close
  callback held in a ref.
- Bridge payload safety: an ErrorBoundary now turns a malformed payload into a
  safe recovery screen; the client still validates the envelope.
- Unvalidated Jira link: the created/existing URL now passes `safeUrl`; a
  relative fallback is rendered as text, not a dead link.
- Regression gaps: added tests for discarded simulation, stale-head refresh,
  successful commit, resolver warnings, focus trapping, single-flight
  confirmation, unknown outcomes and expired-preview refresh.
- Font licence notices: the three OFL files are emitted to `dist/licenses/`.
- Nav label contrast: switched from `#7F7485` (4.43:1) to the muted token
  (5.20:1).
- Eligibility flags: setup submission is disabled for non-reviewers, and
  Jira action buttons are disabled when `canCreate` is false, with an
  explanation.
- Dialog dismissal during a create: Escape, backdrop and the close button are
  ignored while the create request is in flight.

## 8b. Final correction pass (F-01 - F-06)

**F-01 simulation isolation.** Root cause: a completed simulation survived
navigation to history and the commit handler only checked `busy`. Correction:
`commit` now rejects any active simulation, History hides the commit form and
shows a Reset control, all Jira action entry points are disabled, and
`simulate` uses its own ticket so discarded pending replies cannot return.
Regression: complete a simulation, open history, assert zero `commitEvidence`
calls and no commit control.

**F-02 revision authority.** Root cause: HistoryView derived a head from the
list while App committed with a separately cached snapshot. Correction:
verified history is now authoritative; a newer head replaces the in-memory
snapshot, an older async history reply is discarded, history is cleared on
authorization/source failure, and the commit form requires
`authorityReady` (history loaded, head equal to the snapshot, status verified).
`CommitForm` passes `expectedRevision`, and `commit` refuses if it differs from
the snapshot. Regressions cover an externally advanced head, an older history
reply arriving after a newer investigation, and a commit carrying revision 2.

**F-03 expired-preview recovery.** Root cause: the earlier regression expired a
preview before it was issued, and the dialog kept a rejected token usable.
Correction: after a `createAction` `INVALID_INPUT` the token is discarded (never
resubmitted), the action identity/subject/revision/project are retained, and
"Refresh preview" requests a new token. Pending/unknown correlation ids are
rendered outside the preview block so they survive preview invalidation. The
merged Phase 6D backend already supports reconcile-only previews for reserved
historical actions, so no backend restriction was added. Regression covers
unknown -> expiry -> refresh -> reconcile with identical action fields and
distinct tokens.

**F-04 installation status recovery.** Root cause: a failed status request fell
through to the setup screen and a dismissed error returned to the loading
screen. Correction: an explicit `loading | ready | failed` status phase, a
dedicated failure screen with Retry, a dismiss that keeps the failure state, and
setup/action gating whenever eligibility is unknown. Regression covers failure,
dismiss, retry and successful recovery.

**F-05 backend warnings.** Root cause: successful status warnings were
discarded. Correction: status warnings are stored and rendered in a separate
installation-health strip (Jira coverage, Confluence coverage, dataset
readiness, dataset version) and in setup; administrator recovery text is shown
verbatim; fixture data is never substituted for a failed live read. Regression
covers a successful retry carrying an integrity warning and partial Confluence
coverage.

**F-06 ambiguous simulation presentation.** Root cause: Overview mixed the
simulated aggregate with canonical batch rows. Correction: Overview, trace and
history always render the canonical saved snapshot; hypothetical results are
confined to ScopeLab. The global simulation callout names the saved revision
shown elsewhere, and Reset restores it. Regression verifies that a completed
REC-103-A simulation still shows the 1,000-unit canonical overview and
canonical B-202 rows.

### Final review of the correction

A second independent review of the complete correction raised one important
and four minor defects. All are fixed with regressions:

- **Important, F-01:** an in-flight simulation left the Jira evidence button
  enabled, so a dialog opened before the simulation completed could still
  create an issue. The button now checks the global simulation state and busy
  state, and the action dialog receives `writesBlocked` as a second,
  handler-level guard. Regressions cover the disabled control and a blocked
  dialog.
- **F-02:** a late history reply could wipe a revision just committed by the
  same screen. An older reply now preserves an existing list that already
  contains the canonical head. Regression covers commit plus late history.
- **F-04:** a failed status refresh with a previous status still in memory lost
  its code, recovery text and request id. `StatusHealth` now renders that
  notice. Regression covers setup followed by a failed refresh.
- **F-01/F-06:** "Compare outcomes" switched gaps without clearing an active
  simulation. It now returns to the canonical snapshot first. Regression
  covers the cleared simulation.
- **F-03:** after "Change project key" the preserved correlation block kept a
  dead Refresh control. It is disabled while no action is bound. Regression
  covers the preserved correlation and disabled control.

### Final minor corrections

Two post-approval corrections were applied without changing backend behavior:

- The Known Limitations text now describes the merged Phase 6D reconcile-only
  preview capability accurately (it works for a reserved historical action
  even after the head advances) and its remaining restrictions.
- The `writesBlocked` predicate shared by `App` and `ActionDialog` now includes
  `busy === 'simulate'`, so an in-flight simulation blocks Jira creation just
  like a completed one. The confirm handler enforces it independently, the
  reconcile control reflects it, and resetting the simulation restores
  eligibility only when status is verified and no simulation remains. A model
  regression and the extended in-flight UI regression cover it.

## 9. Known limitations

- No live Atlassian or Rovo verification; the local browser run uses the
  dev-only mocked resolver client (`dev-preview.html`), which is excluded from
  the Forge build.
- An expired preview can be refreshed through the merged Phase 6D
  reconcile-only path when a durable reservation already exists for the exact
  action identity, even after the investigation head advances. `previewAction`
  then builds a read-only preview from the reserved historical revision, reuses
  the reservation's issue type, and `createAction` reconciles the existing Jira
  issue without a new POST. This still requires current project access, and the
  fresh preview expires after five minutes. If no reservation exists, a
  preview for a non-head revision is rejected with `STALE_REVISION`. If
  reconciliation finds no issue (Jira search visibility can lag), the action
  stays `pending`/`unknown` with its correlation id for manual review; nothing
  is ever re-posted automatically.
- The bridge adapter validates the reply envelope, not every nested payload
  field; the backend is the typed authority, components render optional fields
  defensively, and an error boundary provides a safe recovery screen.
- Some backend-generated recovery or Jira document copy still says RecallIQ;
  the frontend-owned strings and visible product chrome say TraceRivet.
- The Jira project key is remembered in `localStorage` for convenience because
  `status` does not return it; it is re-validated by the backend and never
  grants authority.
- No external font or asset fetch exists; the bundled TTFs increase the UI
  bundle but preserve the approved typography and licences.

## 10. Changed files

- `manifest.yml`, `manifest.template.yml`: global page title only.
- `README.md`: updated run commands and preview description.
- `static/ui/index.html`, `static/ui/package.json`: TraceRivet title, UI test script.
- `static/ui/src/`: new App, typed client, model, types, components, styles,
  brand/font assets, dev-only preview harness.
- `static/ui/test/`: loader, DOM setup, support, fixtures and regression tests.
- `static/ui/preview.test.mjs`: removed (it only exercised the replaced
  placeholder preview).
- `docs/Phase7A.md`, `docs/screenshots/phase7a/`.

## 11. Screenshots

`docs/screenshots/phase7a/`: `overview.png`, `trace.png`, `scopelab.png`,
`history.png`, `history-simulation.png` (F-01 isolation), `setup.png`,
`error.png`, `narrow.png`. They are captured from the labelled local design
harness at desktop and narrow widths.

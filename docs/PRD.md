# RecallIQ | Product requirements
> Phase 3 • v1.0 • 18 December 2026 • Codegeist team build specification
## 01   Release decision
Build one investigation from start to finish. A quality manager enters rejected brake-caliper bolt lot 4471, sees which finished batches may contain it, separates shipped stock from warehouse stock and asks which missing record could change the most decisions.
The decisive moment is a verified substitution. An engineer approved lot 4472, but approval alone cannot prove installation. The user previews both outcomes, requests the actual consumption record in Jira and compares the revised scope against the original.
## Release contract
| Decision | Requirement |
|---|---|
| Primary user | Automotive QA lead. Manufacturing engineers supply evidence. Logistics reviewers inspect destinations. These are workflow personas, not new account roles. |
| Scope | One site, one synthetic plant, one component family, two searchable supplier lots, one active investigation per lot and a bounded population of finished units. |
| Delivery | Jira-hosted Forge Custom UI with a shared TypeScript engine, Forge storage and permission-aware Jira and Confluence reads. Support a clearly labelled local fixture fallback. |
| Freeze | 20 Dec 2026, 23:59 IST. Require the full P0 workflow, tests and release evidence. Reserve 21 Dec for fixes and rehearsal. Internal submission target 22 Dec, 20:00 IST. |
| Success | A fresh tester can identify B-202, explain its uncertainty, locate its shipped units, request evidence once and reproduce a revision without developer intervention. |
## What the numbers mean
Exposure refers only to a link to the investigated lot. A supported exclusion applies within the declared population and evidence revision. It says nothing about other defects. Precautionary scope includes confirmed and potential exposure.
> Prototype boundary • Synthetic training data only. Never release inventory, authorize a recall, notify customers or certify safety. A human reviews every proposed action.
## Reading guide
02 journeys and screens • 03 evidence rules • 04 reference dataset • 05 integration contract • 06 acceptance tests • 07 delivery plan and cuts. All metrics are targets or expected fixture outputs. No implementation results are claimed.

# The investigation workflow
> 02   /   User journeys • Every numbered requirement on this page is P0.
## Journey A   /   Quality manager scopes a lot
| ID and view | Interaction and observable result |
|---|---|
| F01 • Setup | On first use, show demo label, dataset version and source availability. Load fixtures once per installation. Choose a writable Jira project and accessible Confluence page references. Reopening preserves work. |
| F02 • Investigation | Trim the lot ID, preserve leading zeros and require an exact supplier, part and lot match. Offer a disambiguation list if needed. Show investigation ID, revision, as-of time, covered population and three exposure counts. |
| F03 • Distribution | Filter by exposure, batch and location. For every batch list counts, shipment IDs and destination or warehouse. Show filtered and original totals separately. Selecting a count opens the corresponding rows. |
| F04 • TraceGraph | Select a batch to see the backward path to component consumption. Select a lot to trace forward. Each edge opens its record ID and source. Show disputed paths as disputed and offer the same evidence in a keyboard-accessible list. |
## Journey B   /   Engineer challenges the boundary
F05 • Evidence. Select B-202. Group Jira defects, SOPs, deviations and change orders by type. For each show matched part, revision, source link, effective interval and recorded approval status, person and date where applicable. Mark unknown fields explicitly. Distinguish a document author from an approver.
F06 • Evidence Navigator. Rank unresolved questions by distinct units whose classification could change. Open the top item to see the competing claims, impacted batch, shipped count, required evidence and proposed responsible team.
F07 • ScopeLab. Preview either permitted resolution and show before, after and changed units. A persistent Simulation label and Reset control separate previews from saved results. Disable writes from a preview.
## Journey C   /   QA coordinates follow-up
F08 • Actions. Preview one Jira evidence request or containment review, confirm the project and submit. Return an issue link and current creation status. Cancelling leaves Jira unchanged.
F09 • Decision history. A reviewer chooses a verified synthetic record, inspects it, records a reason and confirms a new revision. Show who changed what, source version, previous and new counts, and affected IDs. Reload to reopen either snapshot.

Write policy • Restrict setup and revision commits to designated demo reviewers (initially the installer). Require Jira create permission for actions. All other authorized users can inspect and simulate. Deny unrecognized roles by default.

# Evidence and calculation rules
> 03   /   Mayukh owns the calculation. The dashboard and any Rovo actions consume identical results.
## Define the population before tracing
Identify units from the finished-unit register for the plant, part and time window. Include units with missing genealogy. Use stable unit IDs and directed edges from lot through consumption and assembly to finished units. Location is independent. Reject a missing register, conflicting unit identities or an invalid denominator with an incomplete-scope error. Do not display clearance or a definitive total.
## F10   /   Classify each unit once, in this order
| State | Rule and explanation shown to the user |
|---|---|
| Confirmed C | At least one verified, applicable physical record establishes target-lot installation. Retain confirmation when a contextual document disagrees and flag the conflict. A correction requires a reviewed superseding physical record with explicit lineage. |
| Potential U | No conclusive target path and incomplete, disputed or inaccessible material genealogy. Include units with unverified substitutions or unresolved conflicts. Show a reason code and the evidence needed. |
| Excluded X | All relevant component positions are accounted for by verified alternate provenance, with no material unresolved conflict. Show alternate lot, record and completeness basis. Otherwise classify U. |
Use sets of unit IDs. C, U and X are disjoint and cover N. Precautionary scope = C + U. Count each unit once even if two paths reach it. For each state, shipped + warehouse + unknown = state total. Conflicting locations become unknown without altering exposure. Never infer location from a planned shipment.
## F11   /   Rank evidence questions
Hold the saved revision fixed. For each gap, independently simulate each admissible outcome and recompute using F10. Count distinct units with different states across outcomes. Sort by impact descending, then impacted shipped units descending, then gap ID ascending. Display unmodelled gaps separately with impact unknown. Overlapping impacts cannot be summed.
## Evidence integrity
Treat exact part or lot references in Jira and Confluence as context. Record source versions and explicit applicability. Missing contextual documents produce a coverage warning. Missing material physical proof blocks exclusion. Preserve prior observations when newer evidence arrives. Flag cycles, stop the affected traversal and keep unresolved units in U unless independent confirmation exists.
> A simulation is never evidence. An approved deviation, a closed Jira issue or an agent response alone cannot change physical provenance.

# Reference dataset and test oracle
> 04   /   Synthetic fixture v1 • One required bolt position per unit • IDs U0001 through U2400
## Agreed baseline for supplier S1, part BC-BOLT, lot 4471
| Batch and units | Physical evidence | Shipped / stock | Expected |
|---|---|---|---|
| B-201 • 0001–0840 | A-102, PR-102 verified 4471 | 520 / 320 | C 840 |
| B-202 • 0841–1000 | A-103, PR-103 provisional 4471. DEV-042 permits 4472. Actual use unresolved. | 60 / 100 | U 160 |
| B-203 • 1001–2400 | A-104, PR-104 verified 4472, complete | 900 / 500 | X 1,400 |
Assign the first shipped count in each inclusive range to SH-301, SH-302 and SH-303 respectively, headed to Dealer A, B and C. Assign remaining units to WH-02. Baseline totals are 1,480 shipped and 920 in stock. Within the 1,000 precautionary units, 580 shipped and 420 remain in stock.
## Evidence pack
Use a Jira defect referencing BC-BOLT and 4471. Link an inspection SOP, DEV-042 with approval by synthetic engineer QA-01 on 15 Dec, and change order CO-017 with approval by ENG-02 on 16 Dec. Both approvals permit alternate lot 4472 for A-103 on 17 Dec. Neither records actual consumption. Include a similar part BC-BOLT-2 as a negative control. Map logical labels to real site IDs during setup.
## EC-001   /   Expected outcomes
| Observation | C / U / X | Precautionary | Shipped / stock in scope |
|---|---|---|---|
| Baseline | 840 / 160 / 1,400 | 1,000 | 580 / 420 |
| Verified 4471 | 1,000 / 0 / 1,400 | 1,000 | 580 / 420 |
| Verified 4472 | 840 / 0 / 1,560 | 840 | 520 / 320 |
Use two mutually exclusive fixture records, REC-103-A and REC-103-B, each superseding provisional PR-103 after review. Both cover all 160 positions. Previewing either leaves baseline unchanged. Committing B moves exactly U0841–U1000 from U to X.
> Control query • On the original dataset, investigating 4472 yields C 1,400, U 160 and X 840. Derive all counts from records. Never branch on the demo lot ID.

# Integration and data contract
> 05   /   Freeze these interfaces on 18 Dec. Hrishi owns the resolvers, Mayukh the types and Soham the client.
## Required records
Use string identifiers scoped to the installation and dataset version, UTC ISO timestamps and immutable source versions. Expand fixture ranges into distinct unit IDs for computation. Persist compact ranges, referenced versions and summaries. Keep the engine independent of Forge APIs.
| Record | Required fields |
|---|---|
| Register and location | unitId, batchId, assemblyId, plant, partId, builtAt, requiredPositions. Location events carry unitId, eventId, observedAt, state and destinationId. |
| Evidence | id, kind, sourceMode (live or fixture), sourceId, version, effective window, partId, claims, status and optional approval metadata, URL and supersedesId. |
| Consumption | supplierId, lotId, assemblyId, unitIds, position, evidenceId and verification state (provisional, verified or superseded). |
| Revision | investigationId, revision, parent, inputVersion, sourceVersions, ruleVersion, reviewerId, timestamp, reason, counts, unit classifications and evidence references. |
## Resolver boundary
| Operation | Input → result |
|---|---|
| setupDemo | projectKey, pageRefs, datasetVersion → readiness, source modes and warnings. Idempotent. No automatic Jira or Confluence writes. |
| investigate | supplierId, partId, lotId, datasetVersion → initial or current revision, C/U/X, location totals, batch rows, gaps and coverage. |
| explain / simulate | revisionRef + batchId → paths, references and reasons. revisionRef + gapId + outcomeId → preview counts and changed IDs. |
| createAction | revisionRef, gap or batch ID, type, projectKey, confirmation → issueKey, URL or reconciliation state. |
| commitEvidence / history | expectedRevision, recordId, reason, confirmation → saved revision and diff. investigationId → ordered summaries with detail by revision. |
## Failure contract
Return a request ID, stable code and recovery instruction. INVALID_INPUT or UNKNOWN_LOT clears old results. FORBIDDEN hides protected content. STALE_REVISION reloads before retry. SOURCE_UNAVAILABLE shows partial coverage. WRITE_UNKNOWN requires reconciliation. Recompute results server-side and reject client-supplied totals, reviewer identities or arbitrary URLs.

# Acceptance and reliability
> 06   /   Run against the freeze candidate. Record build ID, fixture version, expected and actual results, owner and evidence.
## P0 pass conditions
| Test | Procedure and required result | Owner |
|---|---|---|
| T01 • F01–03 | Install cleanly, set up twice and query both lots. Match every count on page 04 with one fixture set. Unknown lot and ambiguous supplier never show a prior result. | Hrishi |
| T02 • F04–05 | Trace B-202 both ways. Open live defect and accessible Confluence references. Show approval history and SOP. Ignore BC-BOLT-2. Verify denied access with a restricted account. | Hrishi + Soham |
| T03 • F10 | Duplicate a path, remove one alternate record, inject a cycle and conflict two locations in separate tests. Respectively count once, downgrade affected exclusion to U, terminate with warning and classify location unknown. | Mayukh |
| T04 • F06–07, F11 | Baseline EC-001 impact = 160. Add independent test gaps of 90 and 45 with overlap and equal-impact controls. Check sort, unique IDs and both scenario results. Reset and reload preserve the saved revision. | Mayukh + Soham |
| T05 • F08 | Cancel creates zero issues. Confirm twice creates one. Show request type, lot, revision, impacted count, evidence required and permitted links. Handle denied writes and lost responses without blind retries. | Hrishi |
| T06 • F09 | Commit REC-103-B once. Match page 04, reopen revision 1 unchanged and reject a concurrent stale commit. Changing only DEV-042 approval leaves the original classification intact. | All developers |
## Non-functional requirements
N1 • Security. Authorize every operation in the caller’s site context. Recheck source visibility before displaying cached data or history. No secrets, restricted excerpts or raw records in logs. Verify isolation between two installations. Leave restricted references redacted.
N2 • Reliability. Reserve a unique action key per investigation, revision, subject, type and project before sending. Serialize competing writes. On uncertain response, reconcile by correlation ID before allowing another attempt. Never report success without a returned or verified issue.
N3 • Performance. Target warm engine calculation under 1 second and usable local fixture results under 5 seconds on 2,400 units. Record median and slowest of ten warm runs. Report live API and cold-start delays separately.
N4 • Usability. At 1280 × 720, complete the critical path by keyboard with visible focus, textual states, readable contrast and a graph alternative. Include loading, empty, denied, partial and retry states. Test a teammate’s first run without coaching.

# Delivery and release control
> 07   /   All times IST • Hrishi coordinates merges • Sahil owns the PPT only
## Individual deliverables
| Owner | 18 Dec • Foundation | 19 Dec • Integrated build | 20 Dec • Freeze evidence |
|---|---|---|---|
| Hrishi | Create final Forge app, repository, contributor access and resolver stubs. Verify Jira write and Confluence read feasibility. | Wire setup, source permissions, snapshots and confirmed Jira writes. Supply installation steps. | Run T01, T02, T05 and joint T06. Tag candidate internally, record permissions and recovery steps. |
| Mayukh | Deliver typed fixtures, baseline oracle, second lot, physical traversal and F10 tests. | Implement impact ranking, simulations, revision diffs and edge fixtures. | Run T03, T04 and T06. Report benchmarks and classification invariants. |
| Soham | Build investigation, distribution and evidence views against shared responses. | Connect real resolvers, trace list, graph, simulator, action preview and history. | Run T02, T04, T06 and keyboard checks. Supply screenshot set and fix failure states. |
| Sahil | Outline the problem, investigation and evidence story. | Draft architecture and before/after slides. Mark mockups clearly. | Deliver editable PPT with actual screens, source credits and measured results only. Replace remaining draft visuals on 21 Dec. |
## Integration gates
18 Dec, 13:00 • Agree on record shapes and example responses. By 21:00 the app loads and renders baseline data. Escalate missing permissions immediately. Keep recall-spike separate.
19 Dec, 21:00 • Run lot 4471, inspect B-202, simulate, create a real Jira issue and persist a revision. If any step fails, stop optional work. Keep the graph simple and use a two-revision table.
20 Dec, 16:00 • Lock a candidate and test on a second site. By 21:00 review T01–T06 and N1–N4. At 23:59 freeze features. Record failed checks explicitly. Incorrect scope, data leaks, duplicate writes, missing live integrations or an unreproducible install block release.
## Strict cuts
P1 only after P0 passes and time remains. First add read-only Rovo explanations from the shared engine. Defer CSV import, Confluence report publishing and advanced timelines. Exclude MCP, Teamwork Graph, ERP sync, ML predictions, autonomous decisions and multi-gap optimization from this freeze.
21–22 Dec • Developers fix release blockers, retest, document installation and record the demo. Hrishi checks distribution, Mayukh validates claims and Soham edits the video. Sahil hands off slides. Verify judge links and retain submission confirmation.

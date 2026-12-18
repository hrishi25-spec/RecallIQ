# RecallIQ | Phase 4 technical design
Contract v1 • 18 December 2026 • Engineering decisions for the synthetic MVP

## 1. One application, two boundaries
The quality lead opens one Jira global page. React owns selection, keyboard navigation and a temporary preview. Forge resolvers own authorization, validation, calculations, persistence and external calls. No direct browser REST calls. The same pure engine may later serve four read-only Rovo actions. The logging sandbox stays independent.

Required Jira hosts the UI and identifies the installation. Optional Confluence supplies exact configured page IDs. A disconnected site can still demonstrate labelled synthetic data. A release candidate must separately demonstrate authorized live reads from both products and a human-confirmed Jira write.

| Path | Owner | Responsibility |
|---|---|---|
| manifest.template.yml, package files, src/index.ts | Hrishi | Registration, scopes, resolver routing, dependency locks |
| src/shared/contracts.ts | Hrishi with both reviewers | Canonical wire API. All consumers import these types |
| src/platform/{auth,schemas,jira,confluence,store,actions}.ts | Hrishi | Planned adapters. No external API in engine code |
| src/engine/{fixture,reference}.ts | Mayukh | Existing synthetic data builder and bounded oracle |
| src/engine/{graph,classify,simulate,rank,snapshot}.ts | Mayukh | Planned generalized engine. Leave oracle independent |
| test/reference.test.mjs, test/export.mjs, examples/ | Mayukh | Expected outputs, regenerated previews, edge tests |
| static/ui/src/{main.tsx,client.ts,style.css} | Soham | Existing preview and typed Forge bridge wrapper |
| static/ui/src/{views,components,state}/ | Soham | Planned screen components, stale reply guards and accessibility |

Use Node 24, strict TypeScript 5.9.3, React 18.3.1, Vite 7 and native Node tests. Use Zod 4 at the resolver boundary and CSS/SVG for the small graph. Use the locked versions of Forge API, KVS, resolver and bridge. Revisit dependencies only for a blocking incompatibility. No graph database, separate backend, egress, customer notification or external AI.

## 2. Wire protocol
The API tuples in src/shared/contracts.ts define [request, success data]. Reply wraps each result in ok, requestId and warnings, plus data or a failure code and recovery text. Keys are exact camelCase. Bridge transports null status input as an empty object. Validate strict object shapes at runtime. Never trust site, actor, reviewer role, URL, counts or authorization from the client.

| Call | Server behavior | View response |
|---|---|---|
| status | Derive capabilities from Forge identity, configuration and live grants. No writes | Setup banner, unavailable sources and disabled controls |
| setupDemo | Reviewer only. Check project, issue type, defect key and numeric page IDs. Insert v1 once. Identical replays preserve history. Reject different mappings until a separate dataset version is used | Show readiness per source and explicit fixture labels |
| investigate | Match trimmed exact tuple, retain zeros, reject ambiguity. Read the saved head or calculate the deterministic v1 baseline from setup data | Identity, revision, C/U/X by location, batches, destinations and ranked gaps |
| explain | Validate revision and batch membership. Return forward and reverse paths, permitted evidence, candidate records and reason codes | Open a batch drawer or accessible evidence list |
| simulate | Use one whitelisted candidate for the gap on a copy. Calculate both sides using the pinned engine. No persistence or external actions | Diff, changed unit IDs and simulation banner |
| previewAction | Validate exact current subject and project. Return sanitized summary, body and opaque caller-bound token valid for five minutes | Display exact outgoing Jira fields, project and Cancel/Confirm |
| createAction | Validate confirmed=true, actor, preview, project rights and current revision. Reserve once. Never accept arbitrary Jira fields | Issue link or pending reconciliation. Disable repeat submission |
| commitEvidence | Reviewer only. Match the expected revision and applicable candidate. Require nonempty reason up to 500 characters. Save a new immutable revision | New snapshot and before/after delta. Clear preview |
| history | Check access again for every revision. Optional revision selects one. Return most recent first | Two-revision comparison including evidence references |

Errors: INVALID_INPUT, AMBIGUOUS or UNKNOWN_LOT clear old results. INCOMPLETE_SCOPE suppresses definitive totals. FORBIDDEN hides inaccessible data without confirming protected records. STALE_REVISION reloads the latest snapshot. SOURCE_UNAVAILABLE permits visibly partial context. WRITE_UNKNOWN requires reconciliation. NOT_READY returns to setup. INTERNAL shows only a request ID. Discard late responses after lot or revision changes.

## 3. Engine decisions
Use installation-scoped dataset v1, plant P1, build date 17 Dec 2026 UTC and one mandatory BC-BOLT position per finished unit. Inclusive ranges expand to U0001 through U2400. Keep the population register independent of graph reachability. Reject missing units, duplicate identities, invalid ranges and mismatched versions. Location is a separate partition. SH-301 through SH-303 identify shipments and WH-02 the warehouse. Do not infer shipment from a plan. Contradictions with no authoritative supersession map to unknown.

Index physical edges in both directions by stable ID. Use visited nodes to deduplicate and an active traversal stack to detect cycles. Record source paths. A shared downstream path alone is not a cycle. Verified target installation wins, with disagreements flagged. Incomplete positions, provisional use and disputed or unavailable material proof keep a unit potential. Exclusion requires complete alternate provenance and no material conflict. Approval metadata and issue status are contextual.

Use the same input version for every simulation. Classify each distinct unit once and enforce C + U + X = N. For each gap compare all admissible outcomes, counting unique units with more than one possible state. Tie-break on shipped impact descending then gap ID ascending. Keep unmodelled gaps separate. Never add overlapping impacts. Baseline EC-001 changes 160 decisions including 60 shipped, even when the precautionary total stays unchanged. For G gaps with at most two outcomes, budget one baseline and 2G traversals. No interacting-gap search.

| Fixture | C / U / X | In scope, shipped / warehouse |
|---|---|---|
| 4471 | 840 / 160 / 1400 | 580 / 420 |
| 4471 with REC-103-A | 1000 / 0 / 1400 | 580 / 420 |
| 4471 with REC-103-B | 840 / 0 / 1560 | 520 / 320 |
| 4472 control on v1 | 1400 / 160 / 840 | 960 / 540 |

Revision decisions are investigation-specific overlays on the baseline. Do not silently rewrite another investigation. Flag related older scopes for re-review when shared provenance changes. A new physical dataset is outside the freeze.

## 4. Persistence and concurrency
Use installation-isolated Forge KVS. Keep identifiers short and server-generated. Use a stable digest of canonical tuples for record keys, never raw free text. No mutable global cache across installations.

| Key pattern | Value and ownership |
|---|---|
| config:v1 | Reviewer-controlled validated mapping. Seed reviewer account ID via a trusted per-environment allowlist for development. Never make first visitor reviewer. For clean installs use a verified Jira administrator setup flow to designate reviewers. |
| data:v1 | Immutable compact ranges and physical source versions. Keep live document content out of this record. |
| rev:INV:N | Complete immutable revision, parent, compressed classification intervals, evidence versions, source lineage, reviewer and timestamp |
| preview:TOKEN | Short-lived server-side mapping of actor, action, exact rendered fields, revision and expiry |
| action:ID | Unique reservation with actor, creation time, subject and correlation label |
| result:ID | Verified Jira issue ID and key, or outstanding reconciliation state |

Keep records below a conservative 128 KiB internal budget. Reject oversize writes before saving. For the two-revision demo read known consecutive keys directly. Insert each next revision with kvs.set(key, value, {keyPolicy:'FAIL_IF_EXISTS'}). Two writers to the same revision cannot both win. A conflict reloads current state. Distinguish a key conflict from storage failure. No separate mutable head or query-based latest selection. Persist a complete snapshot in one operation. Initialize baseline data before publishing ready configuration. Reuse identical staged data after interrupted setup.

The action key includes investigation, revision, subject kind and ID, action type and project, independent of actor or preview token. Reserve it with the same create-only policy. Recheck latest revision and caller permission immediately before a single POST. If another reservation exists, return its verified result or pending state. Store a correlation label on the issue. A timeout, process crash or lost response must never trigger another automatic POST. Reconcile as the authorized user by project and exact label, verify fields and persist a single match. Missing or multiple matches require review. Never expire and blindly recreate a reservation. If the revision changes during the external call, retain the original revision label and show it as historical. KVS and Jira do not share a transaction.

## 5. Live integration boundary
Use @forge/api asUser and route templates. Resolve site and actor from trusted context. Require project browse for data and create-issue rights for writes. Use an administrator-maintained reviewer allowlist for revisions. Block anonymous actors. Read the configured Jira defect via GET /rest/api/3/issue/{key} with selected fields. Read Confluence pages via GET /wiki/api/v2/pages/{id} with approved body format. Accept only exact configured structured evidence fields. Check part token equality so BC-BOLT-2 never matches BC-BOLT. Sanitize rendered text, never inject HTML. Preserve version and explicit approver fields, never infer approval from authorship.

Preview the project, issue type, subject, action, count, correlation and revision. POST /rest/api/3/issue using the selected valid issue type, summary, labels and Atlassian Document Format description. Avoid copying private Confluence text into a broader project. Link only approved shareable references. For reconciliation use a bounded project and correlation label search. Recheck access on every read, including history. Redact private titles, URLs and excerpts. No log payloads or secrets. On 429 honor Retry-After for reads only. Treat 401/403 as access failure and 404 as unavailable. Never substitute fixture data under a live badge.

Manifest scopes cover storage, Jira read/write and Confluence page reads. Validate the exact build with Forge lint. Additional scopes require a concrete endpoint and review. Do not request Confluence write or Rovo actions in the P0 manifest.

## 6. Integration gates and sources
Use short branches from develop. Hrishi owns root files. Mayukh owns engine and generated examples. Soham owns static/ui. Contract changes require both producer and consumer review. Merge through PRs with clean installs, checks, tests, fixture regeneration with no unexpected diff and relative-path UI build. Keep main stable. See README for commands.

18 Dec: lock the types first, then show a working app shell and baseline by 21:00 IST. 19 Dec by 21:00: live read, trace, simulate, create one issue and persist a revision. 20 Dec at 16:00: second-site install. At 21:00 run PRD T01–T06 and N1–N4. Freeze 23:59 IST. If behind, cut Rovo, visual embellishments and exports. Preserve provenance, access checks, duplicate protection and honest source labelling.

Official references for integration checks
- [App compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/)
- [Jira global page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/)
- [KVS write policies](https://developer.atlassian.com/platform/forge/storage-reference/kvs-api/)
- [Jira issues](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/)
- [Confluence pages](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/)

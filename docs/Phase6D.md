# RecallIQ Phase 6D - Secure Jira action execution and reconciliation

Branch `feature/platform`, synchronized with `develop` at `68bf3af`.
Baseline reproduced before changes: 355 tests passing, `tsc` clean. Final:
391 tests, 391 pass, 0 fail before independent final review.

## 1. Implementation summary

`previewAction` and `createAction` are fully implemented. Both remain inside
the frozen shared contract in `src/shared/contracts.ts`; no contract, manifest
scope, engine, fixture, oracle or frontend file changed. Jira work is created
only through the invoking user's `asUser` context, only after an immutable KVS
reservation, and is never automatically retried.

## 2. Architecture and resolver changes

- `src/platform/actions.ts` (new) is the pure, server-owned planner: canonical
  action identity, correlation label and JQL, bounded ADF document builders,
  subject/action eligibility, exposure summaries and document validation.
- `src/platform/resolvers.ts` implements the two handlers on top of the
  existing `loaded()` authorization path, saved-revision validation and
  canonical classification checks.
- `src/platform/jira.ts` gains `createIssue` (single-shot POST) and
  `searchIssues` (enhanced JQL POST) plus typed write errors. Reads keep the
  existing bounded Retry-After policy; writes never retry.
- `src/platform/endpoints.ts` adds two fixed route templates:
  `/rest/api/3/issue` and `/rest/api/3/search/jql`. No parameter is
  interpolated into either path.
- `src/platform/store.ts` adds immutable preview, reservation and result
  records with installation identity, integrity checksums, the 128 KiB budget
  and lost-response reconciliation.
- `src/index.ts` forwards the method/body options through `asUser()`.

## 3. Preview and confirmation lifecycle

1. `previewAction` validates the strict `Action` payload, trusted account and
   installation, project access, create permission, issue-type availability,
   the saved head revision (must be the requested revision), canonical
   classification and exact subject eligibility.
2. The server plans the issue from the canonical snapshot: summary, ADF
   description, plain-text body, labels, impact and location breakdown.
   Nothing from the browser supplies a count, title, description, role,
   timestamp or URL.
3. An opaque 192-bit token is generated. `preview:<token>` stores the
   installation, caller, canonical action, revision, project, issue type,
   exact rendered fields, creation/expiry (five minutes) and deterministic
   action identity, all protected by an integrity checksum.
4. Preview writes no Jira issue and no revision record.
5. `createAction` requires literal `confirmed: true`, a valid unexpired token,
   the same caller and installation, an exact action match, unchanged project
   and issue type, current create permission and the same saved head revision.
6. Authorization, project identity, issue type, preview expiry and the
   current revision are checked both before reserving and after an
   unambiguously successful reservation, immediately before the single
   POST. A failed post-reservation check keeps the reservation permanently
   and reports that no POST was attempted; human review is required.
7. For an existing reservation, a valid confirmation is read-only. After
   the original token expires, preview the exact historical action again
   to obtain a caller-bound reconciliation-only token. A missing historical
   reservation cannot authorize a POST. A revision change in flight keeps
   the original revision association.

## 4. Storage schema and duplicate prevention

Keys are short and validated:

| Key | Immutable value |
|---|---|
| `preview:<48 hex>` | caller-bound rendered preview, 5-minute validity, 10-minute KVS TTL |
| `action:<ACT-id>` | reservation: canonical action, revision, project, issue type, expected summary/labels/normalized description digest, issue type name, correlation, owning `claimId` |
| `result:<ACT-id>` | verified Jira issue identity and fields |

`ACT-id = "ACT-" + SHA-256([investigationId, revision, subject.kind,
subject.id, action.type, project.id, project.key])[0..16]`. It does not depend
on the caller, preview token or request id. The Jira label is
`recalliq-<same 16 hex>`.

All records are written with `FAIL_IF_EXISTS`. A reservation is never
deleted or expired. Only the invocation that receives an unambiguously
successful create-only reservation response AND owns its claim may POST.
A lost reservation response, even when the exact claim is subsequently
read back, can only trigger read-only reconciliation. Concurrent users,
concurrent previews and repeated confirmations therefore converge on at
most one automatic POST.

The guarantee is at-most-once automatic creation attempt per logical action,
not mathematically guaranteed exactly-once external execution: Forge KVS and
Jira do not share an atomic transaction.

## 5. Reconciliation behaviour

When a reservation already exists (or a write outcome is uncertain), RecallIQ:

1. reads and validates the reservation and any immutable result;
2. rechecks caller project access;
3. verifies a recorded issue by exact key before returning it;
4. otherwise searches the configured project with the enhanced JQL endpoint
   and the exact correlation label;
5. verifies exact issue id/key, project id/key, issue type, required labels, summary and complete normalized description against the reservation;
6. persists exactly one valid match create-only;
7. returns `pending` on zero matches (Jira search may lag) and `unknown` on
   multiple matches, incomplete pagination, inconsistent fields, restricted or
   deleted issues, or search failure.

No reconciliation path can issue another create request. Issue keys and links
are only returned after the caller can read and the fields verify, including after a successful create response. The POST is addressed to the pinned Jira project ID, not a potentially remapped key. Contradictory or missing search continuation metadata fails closed.

## 6. Security controls

- Trusted Forge identity and `getAppContext()` installation only; no client
  installation, role, count, field, URL or timestamp is trusted.
- Strict Zod schemas reject unknown fields on every resolver boundary.
- Project access, create permission and issue type are rechecked at new-action preview, confirmation, before reservation and immediately before POST. Existing actions can be reconciled read-only with project and issue access, without new create permission.
- Preview tokens are random, caller-bound, installation-bound, expiring and
  integrity-checked; replay across accounts or installations is rejected.
- JQL is built only from a validated project key and a server-generated hex
  label; route paths are fixed templates.
- `asUser` only; `asApp` is not used. Forge consent exceptions propagate.
- Errors are sanitized; no stacks, upstream bodies, restricted titles, URLs or
  excerpts are returned or logged.
- Storage corruption, checksum mismatch and foreign installation records fail
  closed.

## 7. Test coverage and actual results

New `test/actions.test.mjs` covers: valid evidence and containment previews,
invalid combinations, unknown investigation, stale revision, denied project,
missing create permission, missing issue type, expiration, no Jira write during
preview, no restricted content, explicit confirmation, missing/false
confirmation, forged and tampered payloads, cross-account and cross-installation
replay, revoked permission, revision change, repeated and concurrent
confirmations (same and different users), different previews for one logical
action, lost reservation response, Jira timeout after creation, Jira success
with failed KVS result write, reconciliation with exactly one/zero/multiple
candidates, wrong candidate identity, incomplete pagination, restricted
existing issue, conflicting reservation, and corrupted preview/result records.

`test/platform.test.mjs` additionally covers the two fixed routes, the
server-shaped create body, single-shot create behaviour, enhanced search
parameters and malformed search rejection.

Verification (all local):

- `npm run check`: pass
- `npm test`: 391 tests, 391 pass, 0 fail
- `npm run build:ui`: pass
- `forge lint` (16.2.0): no issues
- `node test/export.mjs`: no example diff
- `git diff --check`: clean
- Installed Forge bundler, local webpack config only: `hasErrors=false
  hasWarnings=false`. `forge build` was NOT run because CLI 16.2.0 uploads a
  build artifact.

An independent whole-branch review found two important lifecycle defects (a
failed post-reservation recheck burned the permanent reservation; an uncertain
create became unreachable once the revision advanced) and five minor ones
(issue-type rename misreported as corruption, silent destination truncation,
previews never expiring, revision-specific recovery text, and an incomplete
corruption test). All seven are fixed and covered by regression tests.

No live Atlassian call was made. These results prove local and mocked
integration only.

## 8. Changed files

- `src/platform/actions.ts` (new)
- `src/platform/resolvers.ts`
- `src/platform/store.ts`
- `src/platform/schemas.ts`
- `src/platform/jira.ts`
- `src/platform/endpoints.ts`
- `src/index.ts`
- `test/actions.test.mjs` (new)
- `test/fakes.mjs`
- `test/platform.test.mjs`
- `test/resolvers.test.mjs` (test name only)
- `docs/Phase6D.md`

## 9. Remaining risks

- KVS and Jira are not transactional. A POST may succeed while its response or
  result record is lost; reconciliation handles the common cases, but lagging
  Jira search can leave an action `pending`.
- A reservation is intentionally permanent. If Jira definitively rejects the
  single POST, the logical action cannot be retried automatically and needs a
  human.
- Preview records expire through KVS TTL after ten minutes; reservations and
  results never expire.
- Identical concurrent confirmations may both observe the same verified issue; there is at most one automatic POST. An uncertain KVS reservation or failed post-reservation check may result in zero attempts and requires manual review.
- Jira may change a description/labels via automation; conservative complete normalized-text verification reports unknown rather than certifying a changed issue.
- A small race remains between the final recheck and the external request; no atomic Jira/KVS transaction is available.
- Reconciliation is bounded to five search pages / 200 issues; beyond that it
  reports `unknown` for manual review.
- Issue-level security can hide a real issue from the caller; RecallIQ then
  reports `unknown` without disclosing the key.
- The relative `/browse/KEY` fallback is used only when the trusted invocation
  context has no valid site URL.
- No live Jira verification has been performed.

## 10. Live Jira verification checklist

1. `forge lint` on the registered app; confirm no manifest scope change.
2. Deploy to the development environment and install on the development site.
3. Run `setupDemo` with a real project, issue type, defect key and page ids.
4. `investigate` lot 4471; confirm 840/160/1400 and EC-001 impact 160.
5. Preview an evidence action for EC-001; confirm summary, body, project, issue
   type, 5-minute expiry and correlation label.
6. Confirm once; verify exactly one Jira issue with the correlation label and
   ADF description.
7. Confirm the same preview again; verify `existing` and still one issue.
8. Confirm from a second authorized account; verify no second issue.
9. Revoke create permission; verify `FORBIDDEN` and no issue.
10. Commit a revision after preview; verify `STALE_REVISION`.
11. Simulate a lost/timeout response; verify `unknown` then reconciliation,
    never a second POST, including after a later revision commit.
12. Verify a restricted issue is reported without key or URL.

## 11. Frontend and Rovo handoff

Frontend: call `previewAction` with the exact `Action`; show `summary` and the
plain-text `body`; keep `previewId` only in memory. On confirm, send the same
action plus `previewId` and `confirmed: true`. Render `created`/`existing` as
the issue link, `pending`/`unknown` with the correlation id and a reconcile
button. If the original token expired, request a fresh preview for the exact reserved action (including its original historical revision) and show the reconciliation-only warning. Render `STALE_REVISION` by reloading. Never retry an ambiguous create
automatically and never send Jira fields.

Rovo remains out of scope for this phase. Only read-only explanation actions
should be considered later; no Rovo action may bypass the reservation,
authorization or reconciliation path above.


## 12. Independent final review corrections

The original submitted archive reproduced all 391 tests, but verification
exposed these failures in the acceptance boundary:

- **F-01:** a lost reservation response still authorized a POST (the old
  regression explicitly expected this); now only a newly acknowledged claim
  authorizes creation.
- **F-02:** a revision, permission, issue type, project or expiry change
  during the reservation could pass the earlier recheck; now checks occur
  both before and after the reservation. Project ID is pinned in the POST.
- **F-03:** reconciliation accepted matching metadata with unrelated bodies
  and did not verify the stored Jira issue ID, or verify the initial create
  response through a permission-checked read. Now complete normalized
  descriptions, labels and exact identity are verified before disclosure.
- **F-04:** historical uncertain actions became unreachable after their
  five-minute token expired. Fresh historical previews are restricted to
  existing reservations and are reconciliation-only.
- **F-05:** missing/contradictory enhanced-search pagination metadata could
  be interpreted as completion. It now fails closed.
- **F-06:** an existing result with a missing reservation could allow a new
  claim; the resolver now fails closed.

Regression tests cover the above, including expiry during reservation and
a lost reservation response resulting in zero POSTs. The action storage
schema adds the normalized description digest, original issue type name and
a reconciliation-only preview flag. These are unpublished Phase 6D records;
no migration is needed before the first deployment of Phase 6D. Existing
Phase 6A–6C storage and shared contracts are unchanged.

The final review is local and mocked; live Jira verification remains
required. Jira's visibility can lag and issue-level permissions can hide
matches; reconciliation cannot establish global uniqueness across issues
that are invisible to the current user. No automatic retry is permitted.

Independent final review verification:

- `npm run check`: pass.
- `npm test`: 399 passed, 0 failed (eight net new regression tests).
- `npm run build:ui`: pass.
- `node test/export.mjs`: no changes relative to Phase 6C examples.
- No Forge lint/bundling, uploads, deployment, site mutation or live API requests
  were performed by the independent reviewer; rerun Forge lint on the registered
  application before deployment.

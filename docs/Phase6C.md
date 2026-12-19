# RecallIQ Phase 6C - Platform and engine integration

Branch `feature/platform`, based on `b1dc374` (engine PR #4 merged into
`feature/platform`). Baseline reproduced before changes: 293 tests passing,
`tsc` clean.

## 1. Architecture and integration decisions

- The engine stays pure and Forge-free. `src/platform/resolvers.ts` owns
  authorization, request validation, persistence, projections and live
  evidence. `src/index.ts` remains the only module that touches the Forge SDK.
- `src/platform/dataset.ts` hydrates the durable `data:v1` record back into the
  engine `Dataset`. Ranges (register, records, candidates, events) come from
  storage; source definitions come from pinned fixture v1 and are accepted only
  when every stored source id and version matches exactly. The stored dataset
  digest is rechecked. Duplicate source ids, unknown ids, missing ids, version
  drift and conflicting physical identities all fail closed as `INTEGRITY`.
- The synthetic physical dataset is never mixed with live documents. Live Jira
  and Confluence records are retrieved per request through the Phase 6B
  evidence service, are labelled `mode: "live"`, and never enter
  classification or durable storage. Documentary approval remains context.
- Every resolver reauthorizes against the configured Jira project before
  reading saved revisions or returning history.

## 2. Resolver completion matrix

| Resolver | Phase 6C state | Notes |
|---|---|---|
| `status` | complete (6A/6B) | unchanged |
| `setupDemo` | complete (6A/6B) | unchanged |
| `investigate` | implemented | validates lot, returns saved head or persists revision 1 |
| `explain` | implemented | engine trace plus permission-checked live context |
| `simulate` | implemented | engine simulation only, zero writes |
| `commitEvidence` | implemented | reviewer-only immutable revision transition |
| `history` | implemented | descending immutable revisions, exact selection |
| `previewAction` | NOT_READY | Phase 6D |
| `createAction` | NOT_READY | Phase 6D |

## 3. Revision storage schema and concurrency policy

- Investigation identity:
  `INV-<16 hex>` = SHA-256 of the canonical tuple
  `[supplierId, partId, lotId.trim(), datasetVersion]`. Trimming is canonical;
  matching stays exact and leading zeros are preserved (`04471` is not `4471`).
- Key: `rev:<investigationId>:<revision>` (for example
  `rev:INV-0123456789abcdef:1`). There is no mutable head pointer.
- Record: `schemaVersion`, `kind: "revision"`, `installationId`,
  `datasetDigest`, `investigationId`, `revision`, `ranking`
  (`gapId`/`impact`/`shipped`), the engine `RevisionSnapshot`, and an
  `integrity` SHA-256 over the canonical record body. The engine snapshot
  already carries lot, dataset version, expected units, rule version, parent,
  reviewer, timestamp, reason, source versions, counts, batches, compact unit
  intervals, gaps and evidence references.
- Reads are bounded consecutive-key reads (`MAX_REVISIONS = 8`, two-revision
  MVP). After the first missing key, every remaining bounded key is scanned so
  a multi-key hole or overflow fails closed instead of presenting a shorter
  history. Ancestry (`parent === revision - 1`), investigation identity,
  installation identity, dataset digest, lot, rule version and expected units
  are checked across the chain. Reopened heads are also verified by canonical
  classification, not only structural validation. A commit at the revision
  limit returns an explicit limit message rather than a corruption error.
- Writes are one complete record with `FAIL_IF_EXISTS`. A failed response is
  reconciled by reading the exact attempted key: identical integrity means the
  write landed (`reconciled`), a different record means a competing writer
  (`exists`), an unreadable outcome is `UNCERTAIN` (`WRITE_UNKNOWN`), and an
  absent key is a retry-safe `STORAGE` failure.
- Two concurrent baselines converge on one revision: the loser reads and
  returns the winner. Two concurrent commits from one revision with different
  candidates cannot both win; the loser gets `STALE_REVISION`. A retry after a
  lost response sees the new head and is rejected as stale instead of creating
  another revision.
- Every record is validated on every read: strict schema, installation,
  identity, checksum, engine structural/summary validation and canonical
  ranking projection. Records are rejected above the 128 KiB internal budget
  before writing.

## 4. Contextual source-version policy

- Physical source versions are mandatory integrity pins: hydration and revision
  validation require exact equality.
- Each revision records only contextual versions actually observed during an
  authorized live retrieval before publication. Unconfigured, inaccessible,
  invalid or unavailable sources do not receive fabricated fixture version
  entries. Previous revisions remain immutable.
- Live evidence must be anchored to the Jira project ID and key authorized for
  the current request, and to the configured defect key. A missing or invalid
  anchor suppresses all live documentary evidence; physical calculations
  remain labelled synthetic.
- Investigate, history and evidence commit recheck current source visibility
  before projecting a snapshot. They omit inaccessible contextual version
  metadata from the response while leaving the stored snapshot unchanged.
- Explain returns permitted live documentary evidence alongside synthetic
  physical records, never synthetic documentary substitutes. Changed versions
  or absent historical observations are explicitly labelled as current context;
  historical counts and source metadata are not rewritten.
- Live document bodies, titles, URLs and excerpts are never persisted.
  Hydration retains fixture source identities internally for engine validation;
  fixture documentary versions are not represented as live observations.

## 5. Ranking policy

F11 ranking is computed server-side at revision creation and stored inside the
immutable revision record. On read it is projected through the engine's
canonical gap validation (one entry per saved gap, canonical options/scope,
bounded impact and shipped values). Caller-supplied ranking is impossible: no
request schema contains it. Unmodelled gaps keep `null`, never `0`.

## 6. Authorization guarantees

- Account identity comes only from the Forge invocation context
  (`readTrustedContext`); installation identity only from `getAppContext()`.
- Every operation checks access to the configured Jira project as the caller.
- `commitEvidence` additionally requires the trusted reviewer allowlist.
- Product reads use `asUser`; `asApp` is never used to bypass source
  permissions.
- Client-supplied installation ids, roles, counts, URLs, reviewer ids and
  timestamps are rejected by strict schemas or ignored.
- Forge consent exceptions propagate unchanged.
- `EngineError`, `StaleRevisionError` and `StoreError` map to the established
  failure codes; errors contain no stacks, upstream payloads, secrets or
  private document content.

## 7. Forge bundling correction

Forge CLI 16.2.0 bundles with `@forge/bundler` 7.5.0 (webpack 5.109.2,
ts-loader 9.5.2, TypeScript 5.9.2) and resolves `.ts` through
`resolve.extensions`. `rewriteRelativeImportExtensions` made ts-loader emit
`.js` specifiers that webpack could not resolve back to source. The fix is
minimal: all relative imports under `src/` are now extensionless, and
`allowImportingTsExtensions`/`rewriteRelativeImportExtensions` were removed
from `tsconfig.json`. Engine behavior, strict checking, fixtures and the
reference oracle are untouched. Native Node tests keep working through the
existing `test/loader.mjs` resolver; `test/export.mjs` registers that same
resolver so bare `node test/export.mjs` still runs.

## 8. Acceptance scenarios

| Scenario | C | U | X |
|---|---:|---:|---:|
| Lot 4471 baseline | 840 | 160 | 1400 |
| Lot 4472 control | 1400 | 160 | 840 |
| REC-103-A simulation | 1000 | 0 | 1400 |
| REC-103-B simulation | 840 | 0 | 1560 |

All verified through resolver handlers and production engine functions.
Population is 2400. Baseline confirmed shipped/warehouse 520/320, potential
60/100. EC-001 impact is 160 units including 60 shipped. Committing REC-103-B
creates revision 2 (840/0/1560); revision 1 still reopens as 840/160/1400.
Changing only DEV-042 approval leaves counts and gaps unchanged. The
simulation reduces precautionary scope from 1000 to 840 without persisting it.

## 9. Verification

- `npm run check`: pass.
- `npm test`: 351 tests, 351 pass, 0 fail (~22 s).
- `npm run build:ui`: pass (Vite 7.3.8, 29 modules).
- `forge lint` (16.2.0): no issues found.
- `forge build` (16.2.0, actual installed webpack/ts-loader): build successful,
  build tag `65b47e3a-f44d-43d4-a706-de1473c9183a`. Note: this CLI version's
  `build` command also uploads a build artifact; no deploy, install, upgrade or
  site mutation was performed. The task asked for a local bundler proof
  without upload, which this CLI does not offer as a separate mode.
- `node test/export.mjs`: regenerated examples with no diff.

The verification above describes the original implementation before the final review patch. An independent whole-branch review raised five findings: live contextual
versions were not recorded at baseline, a multi-key revision hole could
truncate history, a commit at the revision limit looked like corruption, a
reopened head skipped canonical classification, and a modelled gap could be
persisted with a null ranking. All five are fixed and covered by regression
tests. Final review added regression coverage for revoked source permissions,
per-revision contextual observations, mismatched project IDs and unconfigured
documentary evidence. Re-run verification after applying the final patch.

## 10. Changed files

- `src/engine/*.ts`: import specifiers only (extensionless).
- `src/shared/contracts.ts`: import specifier only.
- `tsconfig.json`: removed the two `.ts`-extension options.
- `src/platform/dataset.ts` (new): durable-to-engine hydration.
- `src/platform/store.ts`: revision persistence, identity, keys, ranking.
- `src/platform/schemas.ts`: revision record schema.
- `src/platform/resolvers.ts`: five resolver handlers, permission-aware source-version projections and project anchoring.
- `test/dataset.test.mjs`, `test/revisions.test.mjs`,
  `test/investigation.test.mjs` (new); `test/platform.test.mjs`,
  `test/resolvers.test.mjs`, `test/fakes.mjs`, `test/export.mjs` adapted.

## 11. Remaining risks and Phase 6D handoff

- `forge build` uploaded a build artifact because Forge 16.2.0 has no
  bundle-only mode; nothing was deployed or installed.
- Identical concurrent commit requests can both receive success because a
  reconciled lost response and an identical competing write are
  indistinguishable at the KVS layer. Only one revision is ever created.
- `MAX_REVISIONS = 8` is a bounded MVP limit; a longer history fails closed.
- KVS integrity checksums detect corruption, not a malicious writer with
  storage access; installation isolation is the KVS namespace plus the
  embedded installation id.
- Phase 6D still owns `previewAction`/`createAction`, Jira issue preview and
  creation, reconciliation, and Rovo. They remain authenticated, validated and
  `NOT_READY`.

# TraceRivet Phase 10A · Judge installation and distribution readiness

20 December 2026 · `feature/submission-readiness` from `develop` (`7084650`) · Phase 9 merged

**Verdict: not yet independently judge-installable in production.** The product is complete and the Phase 9 baseline is green. The administrator-led setup correction is implemented in the working tree as **10A-1R** (Revision 1 below) with 441 backend and 57 frontend tests passing, but it is **not deployed**, no environment variable was set and no installation link exists. No production deployment, distribution change or live mutation was performed in this phase. This report does not authorize publication or submission.

> **Revision 1 (21 December 2026).** Design 10A-1 was superseded by **10A-1R**, which is now implemented in the working tree: a global Jira `ADMINISTER` check through `GET /rest/api/3/mypermissions`, an exact `RECALLIQ_ALLOW_JIRA_ADMIN_REVIEWER=true` opt-in, and a server-owned reviewer-policy marker in immutable installation configuration. It is not deployed, no environment variable was set and no judge installation was tested. The original audit is retained below; sections 3 and 4 describe the superseded project-administrator proposal unless read together with this revision.

## Revision 1 · implemented design 10A-1R

### What changed

| Area | Original 10A-1 | Implemented 10A-1R |
|---|---|---|
| Administrator authority | `ADMINISTER_PROJECTS` on the selected project through `authorize().onJira` | Global Jira `ADMINISTER` through `GET /rest/api/3/mypermissions?permissions=ADMINISTER` as the invoking user |
| Opt-in | Proposed `RECALLIQ_ALLOW_PROJECT_ADMIN_SETUP` | `RECALLIQ_ALLOW_JIRA_ADMIN_REVIEWER`, exact string `true` only, default false |
| Installation policy | Role-based only | Server-written `reviewerPolicy: jira-admin` marker plus integrity digest in `config:v1` |
| Legacy installations | Not addressed | Never upgradable by an administrator; they remain allowlist-only |
| Scope changes | None expected | None. The official Jira API reference lists `read:jira-work` for the endpoint; `manifest.yml` is unchanged |

### Authorization matrix as implemented

| Caller and state | Result |
|---|---|
| Allowlisted reviewer, flag on or off | Allowed, as before |
| Empty allowlist, flag off | Denied. `reviewerCheck` is `disabled` |
| Non-allowlisted user, flag on, explicit global `ADMINISTER: true`, fresh installation | Setup allowed; configuration is stored with the administrator policy marker |
| Non-allowlisted user, flag on, `ADMINISTER: false` | Denied. `reviewerCheck` is `denied` |
| Non-allowlisted user, flag on, permission response malformed, missing, 401, 403 or network failure | Denied and fail closed. `reviewerCheck` is `unavailable` |
| Non-allowlisted user, flag on, existing legacy configuration | Denied for setup and evidence commits. `reviewerCheck` is `legacy` |
| Non-allowlisted administrator, flag on, administrator-policy configuration | Allowed for setup replay and evidence commits, with the global permission rechecked on every privileged request |
| Administrator permission revoked, or flag turned off after setup | Next privileged request is denied. The stored marker is unchanged |
| Forged frontend role, policy marker or installation metadata | Ignored or rejected. The mapping schema is strict and identity comes from the invocation |

### Implementation map

- `src/platform/auth.ts` · exact flag parsing.
- `src/platform/endpoints.ts` · fixed `myPermissions` route.
- `src/platform/jira.ts` · `isJiraAdmin()` validates the `ADMINISTER` key, `GLOBAL` type and boolean `havePermission`; every other shape fails closed.
- `src/platform/store.ts` · server-owned policy marker, policy digest, create-only persistence, policy conflict rejection and legacy interpretation.
- `src/platform/schemas.ts` · the stored-record marker is optional; the frontend mapping schema still rejects it.
- `src/platform/resolvers.ts` · `status`, `setupDemo` and `commitEvidence` integration. Other resolvers are unchanged.
- `src/shared/contracts.ts` · optional `reviewerCheck` status field.
- `static/ui/src/components/SetupView.tsx`, `static/ui/src/App.tsx` · accurate setup copy and a functional permission-check retry.

### Storage compatibility

The marker is part of the single `config:v1` record written with `FAIL_IF_EXISTS`, so it is published atomically with the mapping. Its digest covers the installation ID, mapping digest and policy. Records without the marker keep their original `mappingDigest` interpretation and are read as legacy allowlist configurations. No stored configuration, dataset, revision or action reservation was rewritten. A policy mismatch fails with `CONFLICT`; a lost write response reconciles against the exact record; cross-installation records still fail integrity checks.

### Tests and verification

| Check | Result |
|---|---|
| Backend suite | **441 passed**, 0 failed (414 baseline + 27) |
| Frontend suite | **57 passed**, 0 failed (55 baseline + 2) |
| TypeScript | Pass |
| Production UI build | Pass |
| Forge lint | No issues |
| Deterministic exports | Unchanged |
| Whitespace check | Clean |

The local Forge bundler check was `forge lint` (no issues) together with the Vite production build. `forge build` was deliberately not run: the Forge CLI command builds **and uploads** an artifact, and this phase is not authorized to upload one.

Coverage added in the working tree (these files are not Git-committed): `test/reviewerPolicy.test.mjs` (8 storage, integrity and concurrent-policy cases), `test/jiraAdminReviewer.test.mjs` (16 authorization cases), `test/judgeSources.test.mjs` (the four judge templates against the real parser) and 2 frontend setup cases. Required cases 1–24 of the revision brief are covered across these and the retained Phase 8/9 suites, except live Jira acceptance, which cannot be run in this environment.

### Independent review

No Critical or Important implementation finding remains. The permission check fails closed, is never cached in the client, and is rechecked on each privileged request. The policy marker is server-owned, integrity-checked and cannot be selected by the frontend. Legacy installations cannot be taken over. The flag-off path preserves the original allowlist behaviour. Minor observations: the environment variable keeps the legacy `RECALLIQ_` prefix as an internal compatibility identifier; the optional `isJiraAdmin` adapter method exists only so old test adapters remain valid, and production always supplies it.

### Deployment readiness

The implementation and automated tests are ready for an **authorized** production deployment and fresh-site acceptance. Independent judge installation is **not verified**: no environment variable was set, no production build was deployed, no installation link exists and no fresh site was tested. Those remain Phase 10B operator steps under the approvals in section 10.

## 1. Verified release baseline

| Item | Verified value |
|---|---|
| Repository | `hrishi25-spec/RecallIQ`, local `~/projects/RecallIQ` |
| Starting branch | `develop`, clean, at `7084650` (merge of PR #10) |
| Phase 9 merge | `7084650`; implementation commit `df5ec41` |
| Working branch | `feature/submission-readiness`, created from `develop` for this phase |
| App ID | `ari:cloud:ecosystem::app/df788e02-7c6f-4f90-989d-8265a84bda39` |
| Development deployment | 2.11.0; latest successful deploy `2026-12-20T14:43:36Z`, major version 2, Active |
| Development installation | `one-atlas-pfus.atlassian.net`, Jira required, Confluence connected, Up-to-date |
| Production deployment/installation | None found. `forge deploy list` and `forge install list` show development only |

The requested branch did not exist locally or remotely. The repository was on clean `develop`; the branch was created from it without committing anything. No worktree reset, clean or stash was needed.

Reproduced on the baseline:

| Command | Result |
|---|---|
| `npm run check` | Pass |
| `npm test` | 414 passed, 0 failed |
| `npm --prefix static/ui test` | 55 passed, 0 failed |
| `npm run build:ui` | Pass |
| `forge lint` | No issues |
| `node test/export.mjs` + `git diff --exit-code -- examples` | Four examples unchanged |
| `git diff --check` | Clean |

The Phase 8 baseline was 413 backend and 49 frontend cases. The Phase 9 additions account for 1 backend and 6 frontend cases. No engine, platform, UI or Rovo behaviour was changed in Phase 10A.

## 2. Fresh-installation blockers

| Prerequisite | Current state | Evidence | Verdict |
|---|---|---|---|
| External installation link | Not created. No production environment or production installation exists | `forge deploy list`, `forge install list` | **Blocker (team)** |
| Reviewer authorization | `setupDemo` and `commitEvidence` require a reviewer from `RECALLIQ_REVIEWER_ACCOUNT_IDS`; a judge cannot set it | `src/platform/resolvers.ts:187,539`; `src/index.ts:101`; `src/platform/auth.ts:43-58` | **Blocker (team)** |
| Setup UI reachability | Save is disabled when `status.reviewer === false`, before the backend can check a project administrator | `static/ui/src/components/SetupView.tsx:150-159` | **Blocker (team, UI)** |
| Installation-scoped configuration | `config:v1` and `data:v1` are written per installation with create-only KVS semantics | `src/platform/store.ts:267-339`; Phase 8 report | Works |
| Dataset initialization | `DEMO_SEED` is bundled in the app; `setupDemo` writes it after validation | `src/platform/demo.ts`; `src/platform/resolvers.ts:250-270` | Works |
| Jira project mapping | Judge supplies their own project key; the app validates it as the caller | `src/platform/resolvers.ts:217-234` | Works with instructions |
| Standard issue-type discovery | `GET /rest/api/3/issue/createmeta/{projectKey}/issuetypes` is already the app's source | `src/platform/endpoints.ts:45-46` | Works with instructions |
| Jira defect record | Judge creates `DEF-01` with exact labelled fields in their project | [judge-sources/DEF-01.txt](judge-sources/DEF-01.txt) validated against the parser | Works with templates |
| Confluence pages | Optional; three page IDs map to SOP, deviation and change | [judge-sources/](judge-sources/) | Works with templates |
| Native Rovo availability | Rovo must be activated on the judge's site; the app detects availability and reports it | [JUDGE_SETUP.md](JUDGE_SETUP.md) section 12; Forge Rovo tutorial | Environment dependency, not team configuration |
| First investigation | `investigate` can persist the baseline revision on first lookup | `src/platform/resolvers.ts`; Phase 8 report | Works per installation |
| Evidence simulation | `simulate` writes nothing | Passing backend tests | Works |
| Human-authorized Jira action | Requires `write:jira-work` (already declared) and Create issues in the project | `manifest.yml`; `authorize().onJiraProject` | Works for a project administrator |
| Verified evidence commit | Same reviewer gate as setup | `src/platform/resolvers.ts:539` | **Blocker (team)** |
| Production environment configuration | Production is a separate environment; the development allowlist does not carry over | Forge environment model | **Blocker (operator)** |
| Authorized fresh-site test | No separate approved test site was available in this phase | Operator constraints | Blocked |

A judge who installs the currently deployed build today reaches a setup screen that says a configured reviewer is required, and cannot proceed. This directly conflicts with the official requirement that the Project be installable and usable in a judge's test environment with complete configuration instructions. Revision 1 removes that blocker in source, but it remains unverified until a production deployment and fresh-site acceptance.

## 3. Authorization assessment

### Current model

- Identity comes only from the Forge invocation context (`src/platform/auth.ts:19-39`). Installation identity comes from `getAppContext().installationAri.installationId` (`src/index.ts:102-108`).
- Reviewer eligibility is a per-environment allowlist parsed from `RECALLIQ_REVIEWER_ACCOUNT_IDS` (`src/index.ts:101`, `src/platform/auth.ts:43-49`). An empty list denies everyone; the first visitor is never promoted.
- `setupDemo` and `commitEvidence` call `requireReviewer` (`src/platform/resolvers.ts:187,539`).
- Jira project permission is checked server-side with `authorize().onJiraProject(projectId).canCreateIssues()` (`src/index.ts:75-82`). Product reads and writes use `asUser()`. There is no `asApp` fallback.
- Configuration and revisions are installation-scoped KVS records, create-only and integrity-checked.

This model is correct for the team's development installation. It is not operable by an external judge, because environment variables belong to the app deployment, not to the installation, and judges do not have Forge CLI access.

### Capability check

**Historical 10A-1 note (superseded).** The paragraph below evaluated the project-administrator design. The current 10A-1R policy uses the global Jira `ADMINISTER` permission through the fixed `GET /rest/api/3/mypermissions?permissions=ADMINISTER` route; the official Jira API reference lists `read:jira-work` for it.

The installed `@forge/api` 8.6.1 exposes `authorize().onJira(projectPermissionsInput)`, and `@forge/auth` types the input as `{permissions: string[]; issues?: Id[]; projects?: Id[]}[]`. Forge documents this as a pass-through to Jira's bulk permissions API. `ADMINISTER_PROJECTS` is a documented Jira project permission key. This showed that a server-side administrator check was possible with the existing Forge API surface; Revision 1 chose the global permission instead.

It does **not** prove the live scope requirement. The existing Jira scopes (`read:jira-work`, `write:jira-work`) are expected to cover the permission check, but a fresh-installation test must confirm it. If Forge reports a missing scope or consent, adding one requires explicit operator approval.

### Threat properties to preserve

| Property | Required outcome |
|---|---|
| First visitor | Never becomes a reviewer automatically |
| Frontend or model-supplied role | Ignored; only the runtime principal and server-side permission check count |
| Every authenticated user | Never granted reviewer rights |
| Existing development installation | Its allowlist behaviour must not change |
| Permission check unavailable or denied | Fail closed |
| Concurrent initialization | Create-only configuration; one mapping wins, the other receives a conflict |
| Cross-installation access | Rejected by installation-scoped KVS and project permission checks |
| Project access | Still required; administrator status must not bypass Jira project permissions |
| `asApp` fallback | Never introduced |

## 4. Historical proposal (superseded) and implemented correction

> **Historical evidence only.** The 10A-1 material in this section (historical design, alternatives table and security implications) records the superseded project-administrator proposal. Do not follow it. The current policy is 10A-1R in the Revision 1 section above: global Jira `ADMINISTER`, the exact `RECALLIQ_ALLOW_JIRA_ADMIN_REVIEWER=true` opt-in and the stored installation policy marker.

**Status: superseded and implemented as 10A-1R.** The project-administrator design below was replaced by the global-administrator design in Revision 1. The 10A-1R code is in the working tree and covered by automated tests, but it is not deployed, no environment variable is set and no fresh-site acceptance has run. No manifest scope was changed in Phase 10A.

### Historical design · project-administrator setup (10A-1, superseded)

1. Extend the Jira permission result with `administerProjects`, checked with `authorize().onJira([{permissions: ['ADMINISTER_PROJECTS'], projects: [projectId]}])` for the current user. Keep the existing `CREATE_ISSUES` check.
2. Add an explicit environment opt-in, for example `RECALLIQ_ALLOW_PROJECT_ADMIN_SETUP`, default `false`. Only when it is exactly `true` may a caller holding `ADMINISTER_PROJECTS` on the selected or configured project act as a reviewer, in addition to the allowlist.
3. `setupDemo`: keep the allowlist fast path. For a non-allowlisted caller, resolve the project first, then require the administrator permission when the flag is on. Continue to require Create issues permission, a standard issue type and valid evidence documents.
4. `commitEvidence`: apply the same helper to the configured project. Reviewer identity is still derived from the invocation context.
5. `status.reviewer`: allowlist, or flag plus administrator permission on the configured project. Before configuration there is no project, so the setup button must be enabled whenever eligibility is known, leaving the backend to verify the entered project. The hint should explain the administrator path. This removes a UI convenience gate, not a security control.
6. Development keeps the flag unset and its allowlist unchanged. Production would set the flag with approval.

Why the explicit flag rather than treating an empty allowlist as administrator access: an empty allowlist currently means "deny everyone". Changing that meaning would silently open access after an accidental clear. The flag is one line of configuration and keeps the secure default.

Tests to add after approval: administrator accepted; non-administrator denied; allowlisted reviewer still accepted with the flag off; forged frontend role ignored; missing identity denied; cross-installation denied; permission-probe failure fails closed; concurrent setup yields one configuration; existing development allowlist behaviour unchanged.

### Alternatives

| Option | Security | Cost | Verdict |
|---|---|---|---|
| 10A-1 explicit flag plus `ADMINISTER_PROJECTS` | Admin role only, opt-in, preserves empty-allowlist deny | Permission probe, auth helper, UI copy, env var | Superseded by 10A-1R |
| 10A-2 empty allowlist enables administrators | Similar effect, but changes the meaning of empty and can open access after a mistaken clear | Smallest code change | Not recommended |
| 10A-3 operator adds judge account IDs to the production allowlist | No code change, but not independent and requires knowing each judge's ID | Redeploy per judge | Fallback only |

### Historical security implications of 10A-1

- A Jira project administrator can initialize an installation and commit evidence when the flag is enabled. That is broader than a named allowlist, but it is an administrative role, scoped to that installation's project, and such a user can already administer project settings and issues.
- No change applies to allowlisted users, and none applies to development while the flag is unset.
- The check must run on every request from the invocation context, never be cached in the client and never accept a payload-supplied role.
- The KVS isolation and create-only configuration continue to separate installations.
- Concurrent administrators are both authorized; the store still permits only one configuration. No new storage key is required.
- If the flag is accidentally enabled on a shared environment, administrators on that environment gain reviewer ability. Operators must set it deliberately and record it.

### Approval required

The current 10A-1R approval list is in section 10. In summary: approve the production flag, the production deployment and test-site installation, Developer Console sharing and the installation link, the product selection, and any manifest scope only if live testing proves it necessary.

## 5. Judge setup steps

The complete guide is [JUDGE_SETUP.md](JUDGE_SETUP.md). In order:

1. Install through the production installation link as a site administrator.
2. Create a Jira project, discover its key and a standard issue-type ID, and create `DEF-01` from the exact template.
3. Optionally create the three Confluence pages from the templates and record their page IDs.
4. Save configuration once with dataset `v1`.
5. Investigate `S1 / BC-BOLT / 4471 / v1` and compare the baseline table.
6. Explore Trace, ScopeLab and Decision history, then simulate both permitted outcomes.
7. Preview and confirm one Jira evidence request, or skip this persistent write.
8. Commit `REC-103-B` as a reviewer to create revision 2, or skip this persistent write.
9. Launch the native agent if Rovo is activated.

Read-only operations are exploration, simulation and Rovo explanation. Persistent writes are setup, first investigation baseline, Jira action creation and evidence commit.

## 6. Reproducible synthetic records

The exact templates are in [judge-sources/](judge-sources/), with the parser rules in its README. They were parsed with the real `parseStructuredDocument` and checked against `documentaryExpectations()`:

| Template | Kind | Identity check |
|---|---|---|
| `DEF-01.txt` | defect | part `BC-BOLT`, supplier `S1`, lot `4471` |
| `SOP-01.txt` | sop | part `BC-BOLT` |
| `DEV-042.txt` | deviation | part `BC-BOLT`, supplier `S1`, lot `4472`, assembly `A-103`, batch `B-202`, approval |
| `CO-017.txt` | change | part `BC-BOLT`, supplier `S1`, lot `4472`, assembly `A-103`, batch `B-202`, approval |

All four passed. The field syntax, identities and approval metadata come from `src/platform/documents.ts` and `src/platform/demo.ts`. No development project key, issue key, issue-type ID or page ID appears in the templates.

Expected engine results were recomputed from the fixture:

```text
baseline  confirmed 840  potential 160  excluded 1400  scope 1000  shipped 580  warehouse 420
gap       EC-001  B-202  impact 160  options REC-103-A, REC-103-B
REC-103-A confirmed 1000 potential 0 excluded 1400 scope 1000 shipped 580 warehouse 420
REC-103-B confirmed 840  potential 0 excluded 1560 scope 840  shipped 520 warehouse 320
```

No live fresh-installation test was possible. No separate approved test site or installation link was available, and creating one is an operator action. The exact operator steps are in [JUDGE_SETUP.md](JUDGE_SETUP.md) and section 11 below.

## 7. Production distribution prerequisites

The official Codegeist 2026 rules were read from the Wayback Machine snapshot of 18 December 2026 because the live Devpost page blocks automated access. The live URL is <https://codegeist2026.devpost.com/rules>; the snapshot is <http://web.archive.org/web/20261218042256/https://codegeist2026.devpost.com/rules>. Key requirements relevant to this phase:

- The Project must be capable of being installed in a judge's test environment via an installation link.
- Entrants must provide access to an installation link for judges and the review team.
- Entrants must include all necessary instructions for configuration and any integrations.
- A demonstration video, text description and category selection are required.
- Judging includes technological implementation ("genuine, working, non-trivial implementation when tested"), design, potential impact, innovation and presentation.
- The submission period ends 22 December 2026 at 12:00 pm Pacific.

Forge distribution findings from [Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/) and [Promote an app to staging or production](https://developer.atlassian.com/platform/forge/staging-and-production-apps/):

| Question | Answer |
|---|---|
| Is the app eligible for external distribution? | Yes, in principle. It declares no Marketplace license and has not been submitted for listing. Sharing requires a production deployment and Developer Console access |
| Required production configuration | Deploy the verified build with `forge deploy -e production`; install and test with `forge install -e production` on an approved site |
| Jira/Confluence installation | Jira is required by the manifest; Confluence is optional. The distribution page controls which products installers can choose |
| Developer Console settings | Distribution status **Sharing** (judges are outside the app owner's organization), app details, product selection, save, then copy the installation link |
| Installation link | Generated only by the authorized operator in the Developer Console. It has not been created and is not claimed here |
| Additional consent/upgrades | The installing site administrator approves the four scopes. A judge site needs Rovo activated for the native agent |
| Native Rovo agent | The `rovo:agent` module ships with the app, but Rovo must be activated on the site by its administrator |
| Environment restrictions | Production is a separate environment. The development allowlist, KVS and installation do not carry over |

Two decisions need the operator's attention:

1. **Product selection.** If the distribution page is configured for both Jira and Confluence, judges can install only on sites running both. Because Confluence is optional, selecting Jira only gives the widest judge compatibility; Confluence can be connected later. If the team wants the documentary pages demonstrated, instruct judges to connect Confluence.
2. **Marketplace bonus conflict.** The rules offer a bonus for a Marketplace-published app. Forge states that an app submitted for Marketplace listing (or carrying a license) can no longer be shared via installation link. The team must either prioritize the required installation link, or prepare a separate unlicensed app copy for judge sharing while pursuing the Marketplace bonus. That choice is outside Phase 10A.

## 8. Security and privacy findings

No hardcoded credential, API token, private key or tracked environment file was found. Text scans covered `ATATT`/`ATCTT` tokens, private-key headers, API-key and client-secret assignments, long bearer tokens, GitHub and Slack token shapes, e-mail addresses and 24-hex account IDs. `.env*`, logs, `dist`, `node_modules` and `.forge` are ignored.

| Finding | Location | Severity | Human action |
|---|---|---|---|
| Installation identifier is recorded in a historical report | `docs/Phase8.md` lines 42 and 71 | Low | Decide whether to redact if the repository becomes public. It is an installation ID, not a credential |
| Live Jira screenshots show product chrome and the developer avatar initials | `docs/screenshots/phase8/05-jira-action-existing.png` and `06-rovo-historical-revision.png` (confirmed); historical Phase 7 captures not yet reviewed | Low | Review every live capture before public release; crop or redact if required. Do not delete the historical evidence |
| Local Playwright session artifacts are present but ignored | `.playwright-mcp/` | Low | Never include them in a submission or archive; delete locally when no longer needed |
| Old scratch path in a diagnostic file | `docs/tests.txt` | Low | Optional cleanup; it names a prior local workspace, not a secret |
| No project license is declared | Repository root | Decision required | The team must choose a license with the owners. Phase 10A does not decide it |
| Bundled fonts have their own license notices | `static/ui/public/licenses/` | Handled | Keep the notices with any public copy |
| No Atlassian account IDs or real e-mail addresses in text | Repository-wide scan | Clean | The only address is a test URL example; recheck screenshots manually |
| No external egress or external AI provider | `manifest.yml`, source | Clean | None |

The Rovo actions remain read-only and bounded. The Jira action path remains human-confirmed and duplicate-protected. The implemented administrator path (10A-1R) broadens who can act as a reviewer in an opted-in environment; that is the main security decision in this phase.

## 9. Test results

### Historical Phase 10A run (before Revision 1)

| Check | Result |
|---|---|
| TypeScript (`npm run check`) | Pass |
| Backend suite | 414/414 |
| Frontend suite | 55/55 |
| Production UI build | Pass |
| Forge lint | No issues |
| Deterministic exports | Unchanged |
| Whitespace check | Clean |
| Judge templates parsed and matched to fixture expectations | 4/4 |
| Baseline and simulation counts recomputed from the engine | Match the documented values |
| Fresh-installation acceptance | **Not run**; blocked by authorization and the absence of an approved test site |
| Native Rovo on a judge site | **Not run**; requires Rovo activation and a deployed judge installation |

### Revision 1 final run

Backend **441/441**, frontend **57/57**, typecheck, UI production build, Forge lint, deterministic exports and whitespace all pass. The full Revision 1 table is in the Revision 1 section above. Fresh-installation acceptance and native Rovo on a judge site remain **not run**.

The earlier ad-hoc template validation is now the working-tree regression `test/judgeSources.test.mjs` (not Git-committed). The Revision 1 authorization regressions are in `test/reviewerPolicy.test.mjs` and `test/jiraAdminReviewer.test.mjs`, plus two frontend setup cases.

## 10. Outstanding approval requirements

1. Approve setting `RECALLIQ_ALLOW_JIRA_ADMIN_REVIEWER=true` in production (10A-1R is implemented; the variable is not set).
2. Approve deployment to production and installation on a separate test site.
3. Approve enabling Developer Console sharing and generating the installation link.
4. Decide the Jira-only versus Jira+Confluence distribution selection.
5. Decide whether to pursue the Marketplace bonus and how to keep a shareable unlicensed version.
6. Decide the project license with the owners.
7. Approve any screenshot redaction before public release.
8. Confirm Rovo activation on the test and judge sites, or document the agent as unavailable.

## 11. Phase 10B handoff

Do these in order. Every live step needs explicit operator approval; none was performed in Phase 10A.

1. **Approve the 10A-1R policy and the production variable.** The code and tests are in the working tree.
2. **Set the approved production environment variable.** With approval, set `RECALLIQ_ALLOW_JIRA_ADMIN_REVIEWER=true` for the production environment and confirm the exact value through the approved CLI or console path. Do not set it in development. Redeploy the verified build if Forge requires the variable change to take effect.
3. **Verify the build.** From a clean tree run `npm run check`, `npm test`, `npm --prefix static/ui test`, `npm run build:ui`, `forge lint`, `node test/export.mjs`, `git diff --exit-code -- examples` and `git diff --check`. Record the exact versions and counts (currently 441 backend and 57 frontend).
4. **Deploy to production.** With approval: `forge deploy -e production`. Record the deployment timestamp and version from the successful output.
5. **Install on an approved fresh site.** With approval: `forge install -e production` on a separate approved site with Jira and, optionally, Confluence. Confirm the installation and connections with `forge install list`. Do not reuse the development installation.
6. **Verify permissions live.** As a global Jira administrator confirm setup is permitted. As a non-administrator confirm it is denied. Confirm malformed, denied and unavailable permission responses fail closed, a legacy configuration cannot be taken over, and revoking the permission or disabling the flag blocks the next commit. Record the scopes shown at installation.
7. **Run judge acceptance** in [JUDGE_SETUP.md](JUDGE_SETUP.md) on that site with synthetic records only. Record every persistent write and every expected count.
8. **Enable external sharing.** With approval, Developer Console → Distribution → **Sharing** (not organization-only), select Jira and optionally Confluence, and save.
9. **Generate and verify the installation link.** Copy the link only after sharing is enabled. Verify it as a site administrator who is not an app contributor and is outside the app owner's organization. Never invent or claim a link before it exists.
10. **Verify Rovo** on a Rovo-activated site, or document the agent as unavailable.
11. **Update the Devpost submission** with the verified link, judge instructions, video, text description and chosen category. That is a separate submission action requiring authorization.

Evidence to capture in 10B: production variable state (boolean only), production deploy timestamp and version, fresh-site installation ID (recorded privately), installation link location, setup status, baseline and revised counts, Jira action key, and Rovo prompt/response captures.

## Changed files and Git state

Branch `feature/submission-readiness`, HEAD `7084650` (the Phase 9 merge). The index is untouched; nothing is staged, committed, pushed, merged or submitted.

Tracked modifications in the working tree: `docs/DEPLOYMENT.md`, `docs/SUBMISSION_CHECKLIST.md`, `src/index.ts`, `src/platform/auth.ts`, `src/platform/endpoints.ts`, `src/platform/jira.ts`, `src/platform/resolvers.ts`, `src/platform/schemas.ts`, `src/platform/store.ts`, `src/shared/contracts.ts`, `static/ui/src/App.tsx`, `static/ui/src/components/SetupView.tsx`, `static/ui/test/app.test.mjs`, `static/ui/test/fixtures.mjs`, `test/fakes.mjs`, `test/platform.test.mjs` and `test/resolvers.test.mjs`.

New working-tree files (not Git-committed): `docs/JUDGE_SETUP.md`, `docs/Phase10A.md`, `docs/judge-sources/`, `test/jiraAdminReviewer.test.mjs`, `test/judgeSources.test.mjs` and `test/reviewerPolicy.test.mjs`.

The sanitized review package is generated outside the repository at `~/TraceRivet_Phase10A_revision1_review.tar.gz`.

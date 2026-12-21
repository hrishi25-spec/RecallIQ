# Development deployment and recovery

## Identify the target before changing anything

| Item | Expected |
|---|---|
| Repository and branch | `hrishi25-spec/RecallIQ` · `feature/release-polish` from `develop` |
| Registered app | `ari:cloud:ecosystem::app/df788e02-7c6f-4f90-989d-8265a84bda39` |
| Environment and site | `development` · `one-atlas-pfus.atlassian.net` |
| Jira global page | `recalliq-investigation` · TraceRivet |
| Agent | `tracerivet-analyst` · TraceRivet Analyst |
| Runtime | Node.js 24, arm64, 256 MB |
| Permissions | `storage:app`, `read:jira-work`, `write:jira-work`, `read:page:confluence` |

Use the checked-in `manifest.yml`. Keep the app identity, modules and installation. Never register a replacement or copy the template over it. A contributor needs authorized Forge access and a local CLI login. Keep credentials in the operator's approved credential store. Use Node 24, npm 11 and Forge CLI 16 (Phase 8 used 16.2.0).

## Build and check

On a fresh checkout install locked dependencies with `npm ci` and `npm --prefix static/ui ci`. Reuse valid installed dependencies for repeat checks. Run from the repository root with a clean reference directory.

```sh
git status --short --branch
npm run check
npm test
npm --prefix static/ui test
npm run build:ui
forge lint
node test/export.mjs
git diff --exit-code -- examples
git diff --check
forge deploy list
forge install list
```

The export command regenerates four files. Investigate differences before release. Confirm `static/ui/dist/index.html` points to relative production assets. Check that `dev-preview.html`, mock client markers, diagnostic logs and test IDs are absent. The local preview at `/dev-preview.html` cannot establish installation health.

## Existing installation

Check [deployment history](https://developer.atlassian.com/platform/forge/cli-reference/deploy/) and installation status first. The CLI can show `default` for this development environment and only the major version in listings. Retain the specific version from successful deployment output. If the target or version is unclear, verify in the Developer Console. If the intended code is already deployed, proceed directly to read-only verification.

For a changed, verified build on this development installation only, run the following.

```sh
forge deploy -e development
forge deploy list
forge install list
```

Confirm success, the expected site, Jira and Confluence connections, major version 2 and an up-to-date installation. Stop for operator approval on any scope, permissions or upgrade request. Do not initialize setup, set variables, reinstall, change permissions or repeat the Phase 8 actions on this site. Deploying code cannot revert saved evidence or a Jira issue.

## Fresh installation on a separately approved test site

This procedure is for an authorized operator. Fresh installation, connection changes, source creation, environment changes and initialization are outside this verification run.

1. Verify the target has Jira, access to a standard issue type and a prepared synthetic defect. For documentary coverage, prepare approved synthetic Confluence pages on that same site. Confirm the administrator has approved the site's use and the listed permissions.
2. Use [Forge install](https://developer.atlassian.com/platform/forge/cli-reference/install/) with `forge install -e development`, explicitly select the approved fresh site and required Jira product. Connect optional Confluence for that installation through the supported connection flow. Check both products with `forge install list`. See [Atlassian app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/).
3. Confirm reviewer eligibility privately. `RECALLIQ_REVIEWER_ACCOUNT_IDS` is shared within the environment. The format is `<reviewer-A>,<reviewer-B>`. Empty denies setup and evidence commits unless the Jira administrator path below is enabled. Only with explicit approval, an operator can use `forge variables set --encrypt -e development RECALLIQ_REVIEWER_ACCOUNT_IDS` and supply the **full approved list** at the secure prompt, then redeploy. Never put IDs in a command, screenshot, log or repository. See [Forge variables](https://developer.atlassian.com/platform/forge/cli-reference/variables-set/).
4. Open Jira → Apps → TraceRivet as a configured reviewer with project access and Create issues permission. Enter the **fresh site's** project key, standard issue type ID, defect key, dataset `v1` and optional numeric page IDs. Validate before the one authorized setup. Setup publishes immutable configuration. Recheck source health and grant only approved user consent. A first lookup of a new tuple can persist a baseline and needs approval for this exercise.

### Reviewer policy for a fresh installation

Two server-side paths can authorize setup and evidence commits:

- **Reviewer allowlist:** `RECALLIQ_REVIEWER_ACCOUNT_IDS`, a comma- or space-separated list of Atlassian account IDs. It is shared per Forge environment and is never set by the person installing the app.
- **Jira administrator:** `RECALLIQ_ALLOW_JIRA_ADMIN_REVIEWER` must be exactly `true`. The invoking user's global Jira `ADMINISTER` permission is then checked through `GET /rest/api/3/mypermissions?permissions=ADMINISTER` using the existing `read:jira-work` scope.

Defaults: the flag is off and an empty allowlist denies everyone. Development keeps its existing allowlist and does not set the flag. Installing the app as a site administrator does not itself grant Administer Jira; both are separate checks.

Only a fresh installation initialized through the administrator path stores the `jira-admin` reviewer policy marker. Existing configurations without it are legacy allowlist-only and are never upgraded automatically. Turning the flag off disables administrator access even for a marked installation.

Do not set either variable without approval. If a judge must be authorized explicitly, set the allowlist for that environment and redeploy. Never paste account IDs into a repository, screenshot or log.

### Production distribution for judges

This is a Phase 10B operator action and is not authorized here. Judges need a **production** deployment, a **production** installation on an approved test site, and an installation link generated from Developer Console → Distribution with status **Sharing**. Select Jira first because Confluence is optional; judges can connect Confluence later. Follow [JUDGE_SETUP.md](JUDGE_SETUP.md) and record the link only after it exists. See [Phase10A.md](Phase10A.md) for the Marketplace-bonus conflict and the remaining approvals.

### Existing development mapping for comparison only

| Field | Existing value | Expected context |
|---|---|---|
| Project / issue type | RIQ / 10208 | Bug, standard |
| Jira defect | RIQ-4 | DEF-01, S1, BC-BOLT, 4471 |
| SOP | 4423681 | SOP-01, BC-BOLT |
| Deviation | 4096012 | DEV-042, S1, BC-BOLT, 4472, A-103, B-202 |
| Change | 4259890 | CO-017, same alternate context |
| Dataset | v1 | Synthetic physical records |

RIQ-5 is the already-created evidence request. Keep RIQ-4 as the defect. The parser in `src/platform/documents.ts` reads individual labelled lines such as `Record ID: DEF-01`. Supply Record ID, Dataset version, Part ID, Status, Claim and the expected Supplier ID, Lot ID, Assembly ID and Batch ID where applicable. Kind is `defect` for the Jira anchor and required as `sop`, `deviation` or `change` for pages. Approval requires explicit Approver ID and Approved at fields. Use synthetic role references and UTC timestamps. Respect effective windows and the exact identities in `src/platform/demo.ts`. Mismatched parts, versions, conflicting fields or unreadable documents cannot establish evidence.

## Read-only smoke test

Use the [demo order](DEMO.md) and [operator checklist](SUBMISSION_CHECKLIST.md). Reopen only the existing tuple. Check that source health, current revision 2 and archived revision 1 appear. Launch native Rovo from history, confirm revision 1 in the prompt and compare scope with revision 2. Inspect RIQ-5 directly in Jira. Never submit a new preview or confirmation during this check.

## Troubleshooting

| Symptom | Safe response |
|---|---|
| Forge lint or deploy times out | Verify connectivity and authorized CLI session. Inspect deployment history before retrying any deployment. |
| Empty or stale UI | Check resource path and build time, refresh Jira, check version and environment. A Vite preview is local only. |
| Not ready or forbidden | Check site, signed-in user, project access and the reviewer allowlist or Jira administrator flag/permission privately. The setup panel distinguishes denied from unavailable checks and offers a retry. Preserve existing configuration. |
| Partial context | Check exact document mapping, version, access and connection. Keep the coverage warning visible. |
| Rovo unavailable | Check site availability, consent and agent discovery. Retry from the dialog or use saved screenshots. Do not disable Rovo. |
| Stale revision | Refresh history and inspect the new head. Never resubmit a commit automatically. |
| Pending, unknown or lost response | Retain the claim, inspect the issue and correlation as an authorized user, then refer to [reconciliation](Phase6D.md). Do not create a substitute issue. |
| Corruption, missing revision or conflicting mapping | Stop writes. Record a sanitized request ID, build, time and symptom. Escalate to the app owner for read-only investigation. Never clear KVS, edit stored records, reinitialize, uninstall or rewrite history. |

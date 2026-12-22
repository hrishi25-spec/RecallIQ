# Judge setup and acceptance guide

This guide lets a judge or review-team member install TraceRivet on their own Jira site, configure it with synthetic records, and reproduce the investigation without help from the TraceRivet team.

> **Release handoff (22 December 2026).** The team reports a successful production deployment and has generated a production installation link. The team’s production test screenshots show a configured workspace, the baseline investigation, B-202 evidence and both ScopeLab simulations. These are not a substitute for independent fresh-site acceptance; the checklist below remains the judge's verification procedure. The Phase 10A report is a historical engineering record.

## 1. What you need

| Item | Requirement |
|---|---|
| Atlassian site | Jira Cloud. You must be able to install apps, which in Forge means a site administrator. |
| Jira project | A project where you can browse and create issues. Use a disposable project, not production data. |
| Confluence | Optional. Same site, pages you can read and create. |
| Rovo | Optional. The native TraceRivet Analyst agent needs Rovo activated by the site administrator. The dashboard works without it. |
| Installation link | Use the production link supplied in the Codegeist submission. The signed URL is not stored in this repository. |

TraceRivet requests four Forge scopes: `storage:app`, `read:jira-work`, `write:jira-work` and `read:page:confluence`. It has no external egress and no external AI provider.

## 2. Authorization on a judge installation

TraceRivet has two reviewer paths:

1. **Allowlist.** `RECALLIQ_REVIEWER_ACCOUNT_IDS` is set by the app's developers, never by the installer. It remains the primary path for the development installation.
2. **Jira administrator (10A-1R).** When the deployment enables `RECALLIQ_ALLOW_JIRA_ADMIN_REVIEWER` with the exact value `true`, a user holding the global Jira **Administer Jira** (`ADMINISTER`) permission may configure a fresh installation. The permission is checked server-side as the signed-in user on every privileged request. Installing the app as a site administrator and holding Administer Jira are separate requirements.

The first administrator to configure an installation stores a server-owned administrator reviewer policy with that configuration. Later requests require both that stored policy and the enabled flag. A configuration created before this policy existed is **legacy allowlist-only** and cannot be taken over by a Jira administrator. The flag does not upgrade it. If the flag is later disabled, administrator access stops even though the stored policy remains.

An empty allowlist with the flag disabled still denies everyone. The first visitor is never promoted, frontend role flags are ignored, and installation isolation is unchanged.

See [Phase10A.md](Phase10A.md) for the policy, security implications and approval requirements.

## 3. Install the app

1. Open the installation link supplied by the team while signed in as a site administrator.
2. Choose the Jira site and install the app. Approve the scopes shown.
3. If the distribution is configured for Jira only, Confluence can be connected later from the site's connected-apps settings. If Confluence is offered as an additional connection, select it only if you have Confluence on that site and wish to test documentary coverage.
4. Open **Jira → Apps → TraceRivet**.

The installation link installs the production Forge environment. A development deployment cannot be installed by a judge.

## 4. Prepare the Jira project

Use placeholders in this guide: `<SITE>`, `<PROJECT-KEY>`, `<DEFECT-KEY>`, `<ISSUE-TYPE-ID>` and `<PAGE-ID>`.

1. Create or choose a Jira project and note its key, for example from the project URL or project settings.
2. Choose a **standard** issue type (not a subtask) that the app may use for the Jira actions it creates. Discover its numeric ID by opening this URL in a signed-in browser tab:

   ```text
   https://<SITE>.atlassian.net/rest/api/3/issue/createmeta/<PROJECT-KEY>/issuetypes
   ```

   Find a type with `"subtask": false` and record its `"id"`. This is the same endpoint the app validates against.
3. Create one Jira issue for the defect record. Put the exact text of [judge-sources/DEF-01.txt](judge-sources/DEF-01.txt) in its description and record its key as `<DEFECT-KEY>`. It must be in the same project as `<PROJECT-KEY>`.
4. Confirm you have **Browse projects** and **Create issues** permission in that project.

## 5. Prepare the Confluence pages (optional)

Create three pages on the same site, each with one template copied exactly:

| Page | Template | Record identity |
|---|---|---|
| TraceRivet SOP | [judge-sources/SOP-01.txt](judge-sources/SOP-01.txt) | `SOP-01` |
| TraceRivet deviation | [judge-sources/DEV-042.txt](judge-sources/DEV-042.txt) | `DEV-042` |
| TraceRivet change order | [judge-sources/CO-017.txt](judge-sources/CO-017.txt) | `CO-017` |

Paste the text as plain paragraphs or in a code block, one field per line. Record each page ID from the page URL (`/pages/<PAGE-ID>/...`) or **Page information**.

When Confluence is not connected, or no page IDs are supplied, the app reports Confluence unavailable and continues with the bundled synthetic physical fixture. It does not invent approval pages. The Jira defect record is still required.

## 6. Configure TraceRivet

Open **Jira → Apps → TraceRivet**. The workspace configuration form appears when the installation has no saved configuration.

| Field | Value |
|---|---|
| Jira project key | `<PROJECT-KEY>` |
| Issue type ID | `<ISSUE-TYPE-ID>` |
| Jira defect key | `<DEFECT-KEY>` |
| Dataset version | `v1` |
| SOP page ID | `<PAGE-ID>` or blank |
| Deviation page ID | `<PAGE-ID>` or blank |
| Change page ID | `<PAGE-ID>` or blank |

Choose **Save configuration**. This is the first persistent write: it stores immutable installation-scoped configuration and the bundled synthetic dataset in Forge KVS for this installation only. It does not create Jira issues.

Expected after a valid configuration: **Ready**, Jira **live**, Confluence **live** or **unavailable** when no pages were supplied, dataset `v1`, and **Can create Jira issues** when the project permission is present.

If the deployment flag is enabled and your account holds Administer Jira, the status chip shows **Reviewer**. If the permission check cannot run, the app shows **Not a reviewer** with a retry action; that is not a success state. If the installation already has a legacy allowlist-only policy, an administrator sees that it cannot be taken over.

## 7. Run the investigation

Enter:

```text
Supplier: S1
Part: BC-BOLT
Supplier lot: 4471
Dataset: v1
```

Choose **Investigate**. This may persist the first revision, which is a write to this installation's KVS only. Copy the generated `INV-...` identifier from the heading.

The manufacturing evidence is the bundled deterministic synthetic fixture. Your Jira and Confluence records provide documentary context and are validated against the fixture's logical identities; they do not change the physical counts.

| Metric | Expected |
|---|---:|
| Registered population | 2,400 |
| Confirmed | 840 |
| Potential | 160 |
| Excluded | 1,400 |
| Precautionary scope | 1,000 |
| In-scope shipped | 580 |
| In-scope warehouse | 420 |

The Evidence Navigator should rank `EC-001` for batch `B-202`, covering 160 units, 60 of them shipped. Its permitted outcomes are `REC-103-A` and `REC-103-B`.

## 8. Read-only exploration

These actions do not change saved state:

- **Trace & evidence** → `B-202`: physical path, permitted documentary context, reason codes and candidate records.
- **ScopeLab** → `EC-001`: before/after exposure and the classification changes.
- **Decision history** → revision 1 and its detail.

## 9. Simulate the two outcomes

In **ScopeLab**, keep the saved revision and simulate each permitted outcome. Simulations are temporary and never saved. Reset the simulation afterwards.

| Outcome | Confirmed | Potential | Excluded | Scope | In-scope shipped / warehouse |
|---|---:|---:|---:|---:|---:|
| `REC-103-A` (target lot installed) | 1,000 | 0 | 1,400 | 1,000 | 580 / 420 |
| `REC-103-B` (alternate lot installed) | 840 | 0 | 1,560 | 840 | 520 / 320 |

## 10. Create a Jira action (persistent write)

1. From the `EC-001` gap, choose **Preview Jira evidence request**.
2. Review the preview. It shows the exact summary, body, labels and project before anything is written.
3. Choose **Confirm and create Jira issue**.

This creates a real Jira issue in `<PROJECT-KEY>`. The app reserves the action permanently and reconciles rather than posting a duplicate. A preview expires after five minutes.

## 11. Commit verified evidence (persistent write, reviewer)

This creates an immutable revision and requires reviewer eligibility.

1. Reset any simulation.
2. Open **Decision history** and select the current head.
3. In **Commit verified evidence**, choose `REC-103-B`, enter a reason such as `Verified synthetic consumption record`, tick the confirmation and submit.
4. Expected revision 2: Confirmed 840, Potential 0, Excluded 1,560, Scope 840, in-scope shipped 520, warehouse 320.

Revision 1 remains archived and read-only. There is no delete or rewrite operation. Use a disposable project and installation if you need a clean state; do not clear KVS or edit stored revisions.

## 12. Native Rovo agent (when Rovo is activated)

The **Ask Rovo** and **TraceRivet Analyst** buttons open the native Rovo panel; they do not answer locally. If Rovo is not activated, the dialog says it is unavailable and the dashboard remains usable.

Example prompts, using your displayed investigation ID and explicit revision numbers:

```text
For <INV-ID>, compare saved revision 1 with saved revision 2.
Give confirmed, potential, excluded and in-scope locations.
```

```text
For <INV-ID> revision 1, why is B-202 potential?
Is DEV-042 proof of installation?
```

```text
For <INV-ID> revision 1, simulate both permitted outcomes for EC-001.
Label them hypothetical.
```

Expected: revision 1 has scope 1,000 with 160 potential; revision 2 has scope 840. `DEV-042` permits substitution but cannot prove installation. The two simulations match the table in section 9. Wording varies; compare every number with saved history.

## 13. Acceptance checklist

- [ ] Installed through the production installation link as a site administrator.
- [ ] Opened the workspace from Jira and saw no setup error caused by a missing developer allowlist.
- [ ] Created `DEF-01` and the three optional Confluence pages from the exact templates.
- [ ] Discovered the project key, standard issue-type ID, defect key and page IDs on the judge site.
- [ ] Saved configuration once; the installation became ready and isolated.
- [ ] Reproduced the baseline table exactly.
- [ ] Saw `EC-001` for `B-202` with 160 units.
- [ ] Simulated `REC-103-A` and `REC-103-B` with no saved change.
- [ ] Created one Jira action and did not duplicate it.
- [ ] Committed `REC-103-B` as revision 2 and saw revision 1 archived.
- [ ] Launched the native agent, or recorded that Rovo is not activated.

## 14. Troubleshooting

| Symptom | Cause and safe response |
|---|---|
| Setup button disabled or "requires a configured reviewer" | Check that the signed-in user has global Administer Jira and the installation is fresh. If the reviewer check is unavailable, retry. If the production flag is disabled or the configuration is legacy, stop and report it to the team; installers cannot change the environment variable. |
| Jira project cannot be read | Check project key, browse access and site sign-in. |
| Issue type rejected | Use a standard type from the project's create-metadata response, not a subtask. |
| Defect record invalid | Compare every line with `DEF-01.txt`, confirm part `BC-BOLT`, supplier `S1`, lot `4471` and dataset `v1`. |
| Confluence page invalid | Confirm the page ID, the exact `Kind` for its slot and part `BC-BOLT`. The approval pages must carry lot `4472`, assembly `A-103` and batch `B-202`. |
| Not ready after saving | Read the warning chips. Configuration is immutable; do not try to overwrite it. |
| Rovo unavailable | Ask the site administrator to activate Rovo. Use the dashboard and saved screenshots meanwhile. |
| Unknown Jira action result | Keep the reservation, inspect Jira for the correlation label, and reconcile from the same action. Never create a substitute issue. |

Never use real manufacturer data, never clear KVS, and never test destructive or ambiguous Jira outcomes on a shared site.

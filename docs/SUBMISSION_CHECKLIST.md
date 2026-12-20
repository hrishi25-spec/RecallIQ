# TraceRivet submission handoff

This is a team acceptance checklist. Official competition requirements remain for the team to verify. No submission has been made.

## Engineering evidence

- [x] Recovered the existing work on `feature/release-polish` and compared it with `develop`.
- [x] Verified form spacing, focus, navigation, bounded tables and long values across the [width matrix](Phase9.md).
- [x] Tested ID copy success and denial, head versus archive targeting, Rovo dismissal, retry, disabled state and duplicate prevention.
- [x] Passed backend and frontend suites, TypeScript, production build, Forge lint, reference regeneration and whitespace checks.
- [x] Verified the three read-only Rovo actions, role and installation checks, storage integrity, simulation isolation and legacy Jira reconciliation with fakes.
- [x] Preserved the app identity, scopes, fixture, engine and approved demo state. Prepared [architecture](ARCHITECTURE.md), [deployment](DEPLOYMENT.md) and [demo](DEMO.md) guides.
- [x] Forge deployed development 2.11.0 successfully. The existing installation lists Jira and Confluence as connected and up to date. See the [deployment record](Phase9.md).
- [ ] Confirm the served UI in an authenticated browser before recording.

## Operator verification on the deployed build

Record the environment, time and pass or failure for each item. Use existing authorized sessions only.

- [ ] Open Jira → Apps → TraceRivet on `one-atlas-pfus.atlassian.net`. Confirm the synthetic label, source status and lot disclaimer. Stop if setup appears. Reopen S1 / BC-BOLT / 4471 / v1 and verify `INV-53a9dfd7aaca29d5`, head 2, scope 840. Copy the ID and compare privately.
- [ ] Keep Jira navigation open. Launch Ask Rovo. Check the launcher closes after success and the dashboard remains usable beside the native panel. Resize the application frame through 360, 480, 640, 768, 900, 1024 and 1440 px where possible. Tab through all four labels and Investigate. Check focus clearance, input scrolling with long values and navigation. Restore original values without submitting edits.
- [ ] In Decision history select revision 2 to compare it with revision 1. Then select revision 1 and verify archived status, the head indicator and absence of account IDs. Check both the sidebar Analyst and top Ask Rovo prompts for revision 1. Use the [cue cards](DEMO.md) and compare results. Return to Investigation and check revision 2. Open Trace & evidence, choose B-202 and check its launcher context.
- [ ] Where needed use only the existing 4472 control to test gap and ScopeLab launchers. Check the gap, preview a hypothetical outcome and check its Rovo context. Reset only the temporary simulation. Do not commit or open Jira previews. Reopen 4471 before recording.
- [ ] Inspect RIQ-5 directly. Never recreate, edit, delete or confirm the action again. Use historical screenshots for writes and the original unresolved gap.
- [ ] If an authorized restricted test session exists, verify denied project access or reduced source visibility and missing reviewer controls. Avoid permission changes and trial writes. Keep untrusted-document testing pending unless an approved synthetic source is already available. Do not induce site outages, stale writes or ambiguous creates.
- [ ] Verify the separate fresh-site path only after operator approval. Do not initialize this development site again. Preserve checks as pending when access is unavailable.

## Human preparation

- [ ] Rehearse both cuts, confirm team credits, review fonts and asset rights, and decide project licensing with the owners.
- [ ] Inspect every frame for account details, credentials and unrelated activity. Label local mocks and historical captures. Verify links in a judge-equivalent authorized session.
- [ ] Have the team review the untouched Git index, proposed changes and remaining limitations. Handle source publication and submission separately under explicit authorization.

## Verify with the official Codegeist 2026 materials

- [ ] Confirm dates and time zone, eligibility, team rules and applicable categories.
- [ ] Confirm permitted tools, disclosure requirements, licensing, repository visibility, distribution, installation and judge-access requirements.
- [ ] Confirm the requested fields, media formats and duration, links, submission channel and evidence of receipt. The demo timings here are rehearsal choices.

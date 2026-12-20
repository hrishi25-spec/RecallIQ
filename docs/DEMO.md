# Demonstrate TraceRivet without changing the investigation

## Preflight and order

Use the authorized development site. Open Jira → Apps → TraceRivet and [RIQ-5](https://one-atlas-pfus.atlassian.net/browse/RIQ-5) in separate tabs. Check for private information before screen sharing. Have the fallback images below open locally. Never show login screens, account IDs, raw payloads or unrelated site activity.

1. Reopen **S1 / BC-BOLT / 4471 / v1**. Check `INV-53a9dfd7aaca29d5` and **revision 2**. Copy the ID. If the state differs, stop and use the labelled fallback. Never repair the demo by creating records.
2. In **Decision history** explicitly select **revision 1**. Point out the archived badge and explain the original uncertainty. History changes the selected detail and the Rovo context. Overview, Trace and ScopeLab still use the saved head.
3. Show the pre-commit B-202 trace and ScopeLab images. In Jira show the existing RIQ-5 evidence request, including the legacy title. It is separate from defect RIQ-4.
4. Return to archived revision 1. Open **Ask Rovo**, check the saved revision in the launcher, then **Open TraceRivet Analyst**. Use the questions below. Wait for the answer or use the recorded comparison. ScopeLab on the resolved head has no open EC-001.
5. Select **revision 2** in history. Compare with revision 1, then return to Investigation. Close with what changed and what remains confirmed.

| Saved state | Registered | Confirmed | Potential | Excluded | Scope | Shipped in scope | Warehouse in scope |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 · archive | 2,400 | 840 | 160 | 1,400 | 1,000 | 580 | 420 |
| 2 · current | 2,400 | 840 | 0 | 1,560 | 840 | 520 | 320 |

## Short cut · 80 seconds

| Time | Screen and suggested narration |
|---|---|
| 0–12 s | Show the loaded investigation. “A supplier rejected a lot of brake-caliper bolts. We need to know which finished units may contain them. This is a synthetic investigation.” |
| 12–30 s | Select revision 1. “Of 2,400 units, 840 were confirmed and 160 were uncertain. That put 1,000 in precautionary scope, including 580 already shipped.” |
| 30–48 s | Show B-202 and RIQ-5. “PR-103 was provisional. Approval to substitute another lot did not tell us what was fitted. This existing request asked for physical evidence.” |
| 48–65 s | Show the native historical comparison or its Phase 8 capture. “Rovo explains the saved results. A reviewer recorded verified consumption evidence for the alternate lot.” |
| 65–80 s | Select revision 2. “Scope fell from 1,000 to 840, a 16% reduction. All 840 confirmed units remain in scope. This decision applies only to lot 4471.” |

## Extended cut · 3 minutes 40 seconds

| Time | Action and narration |
|---|---|
| 0:00–0:35 | Reopen the tuple, copy its ID and show live source health. “We are looking at the completed investigation. Let’s reconstruct why its scope changed.” |
| 0:35–1:10 | Select archived revision 1 and show the historical dashboard image. Describe B-201 confirmed, B-202 potential and B-203 excluded. “The missing record could change 160 decisions, 60 of them shipped.” |
| 1:10–1:50 | Show the trace and ScopeLab captures. “DEV-042 allowed substitution. PR-103 did not verify it. EC-001 asks which bolt lot was installed. Finding A would move potential to confirmed. Finding B would reduce scope.” |
| 1:50–2:15 | Open RIQ-5. “This was a human-confirmed request for verification. A Jira status alone cannot change a physical finding.” |
| 2:15–3:05 | Return to the archive, launch the analyst and ask for a historical comparison. If time permits ask for both hypothetical findings. “The assistant reads deterministic results. Hypothetical results stay separate from saved decisions.” |
| 3:05–3:40 | Select revision 2. Show the comparison table and current dashboard. “REC-103-B resolved the uncertainty. Sixty shipped and one hundred warehouse units moved out of scope for this lot. That is 160 divided by 1,000. The entire decision history remains available.” |

## Native Rovo cue cards

Use the displayed ID and name the revisions explicitly. Wording varies. Verify every figure against history before repeating it.

- **“For INV-53a9dfd7aaca29d5, compare saved revision 1 with saved revision 2. Give confirmed, potential, excluded and in-scope locations.”** Expect the table above. Revision 1 is archived. Current live source coverage may differ from recorded versions.
- **“For INV-53a9dfd7aaca29d5 revision 1, why is B-202 potential? Is DEV-042 proof of installation?”** Expect provisional PR-103, units U0841–U1000, 60 shipped and 100 warehouse. The approval permits substitution but cannot verify consumption.
- **“For INV-53a9dfd7aaca29d5 revision 1, simulate both permitted outcomes for EC-001. Label them hypothetical.”** REC-103-A gives 1,000 confirmed, zero potential, 1,400 excluded and unchanged scope. REC-103-B gives 840 confirmed, zero potential and 1,560 excluded. Each changes 160 unit classifications. The latter matches the separately saved decision.

## Fallbacks and judge questions

Use these [Phase 8 live captures](Phase8.md) as historical evidence. Say when switching from the live demo to a saved image. The earlier layout and launcher predate the final fixes.

| Moment | Evidence |
|---|---|
| Before commitment | [Dashboard](screenshots/phase8/01-investigation-dashboard.png) · [Trace](screenshots/phase8/02-b202-trace.png) · [ScopeLab](screenshots/phase8/03-scopelab-rec103b.png) |
| Jira or agent unavailable | [Verified existing issue](screenshots/phase8/05-jira-action-existing.png) · [Historical Rovo comparison](screenshots/phase8/06-rovo-historical-revision.png) |
| Responsive layout | [Local dashboard](screenshots/phase9/local-overview-1440.png) · [Narrow](screenshots/phase9/local-overview-360.png) · [Local history](screenshots/phase9/local-history-1024.png). Mock services and example ID only. |

**Who decides?** The engine classifies evidence. Reviewers confirm verified findings. Rovo can explain or simulate through three read-only actions.

**Can the system duplicate a Jira issue after a timeout?** A permanent claim prevents a second automatic create attempt for the same action. Ambiguous matches require review. There is no cross-system transaction.

**Is this production data or measured savings?** Physical data are synthetic. Jira and Confluence supply authorized context. The 16% figure measures this example's scope change only.

**Can we replay the original write?** No. Do not run setup, reset KVS, change sources or permissions, recreate RIQ-5, submit previews, reconcile by confirming again, or commit evidence. Lot 4472 is a separate control and must never stand in for the rejected lot.

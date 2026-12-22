# TraceRivet architecture

The Jira global page `recalliq-investigation` serves the Iris Bevel dashboard. The TypeScript engine and the platform adapters run inside Forge. The [Phase 4 design](Phase4-Architecture.md) is retained as historical planning material. This document describes the running code.

```mermaid
flowchart LR
  UI[React Custom UI] -->|Typed bridge calls| R[Forge resolvers]
  UI -->|Open with identifiers| A[Native TraceRivet Analyst]
  A -->|Three GET actions| P[Rovo input and response adapters]
  P -->|Read subset| R
  R -->|Validate and compute| E[Pure TypeScript engine]
  R -->|Installation scope| K[(Forge KVS)]
  R -->|As user, reads and confirmed creates| J[Jira]
  R -->|As user, configured pages only| C[Confluence]
```

## Trust and data flow

- `src/shared/contracts.ts` defines request and response types. The production UI imports a bridge client. The standalone preview has its own entry. UI state includes filters, pending requests and temporary simulations. A client cannot authorize itself.
- `src/index.ts` binds Forge, routes and product clients. `src/platform/resolvers.ts` validates payloads, resolves the caller from the invocation and installation from `getAppContext()`, checks configured project access and validates persisted records. Missing identity fails closed. Reviewer eligibility comes from the environment allowlist or the explicitly opted-in global Jira administrator policy introduced in Phase 10A. That fallback requires the exact environment flag, a fresh as-user permission check, and an installation policy marker for existing configurations. Legacy configurations remain allowlist-only; an empty allowlist with the flag disabled denies all non-allowlisted callers. See [the reviewer-policy audit](Phase10A.md).
- `setupDemo` validates the mapping, issue type and structured records before publishing configuration. `status` reports readiness and capabilities. Product calls use `asUser()`. No privileged fallback exists. The Jira scope permits writes, but only the confirmed action path creates an issue.
- `investigate` normalizes an exact supplier, part, lot and version. The first successful lookup of a new lot can persist a baseline. Subsequent lookups return the validated head. `history` returns newest first or an exact revision. `explain` validates batch membership. Access is checked again on reads.
- Live version visibility follows current product access. A historical snapshot preserves recorded versions and counts. A current document may differ or be unavailable. Warnings distinguish these cases. The dashboard receives a reviewer presence marker in the nullable `reviewerId` field. The actual audit identity stays in KVS.

## Evidence and computation

`src/engine` expands the independent register, validates identities and ranges, indexes physical paths and classifies each distinct unit. Location is a separate partition of shipped, warehouse and unknown. Every complete result satisfies `confirmed + potential + excluded = registered`. Precautionary scope is confirmed plus potential.

| Evidence | Effect on exposure to the target lot |
|---|---|
| Verified target installation | Confirmed, with conflicting evidence flagged |
| Provisional, missing or unresolved material proof | Potential unless verified target use already establishes exposure |
| Complete verified alternate provenance without material conflict | Excluded for this lot |
| Defect, SOP, deviation or change order | Context only. Approval cannot prove physical use |

Physical records in v1 are synthetic. Configured live documents must match their slot, identity, dataset and exact part. An unavailable document produces a coverage warning. Document text never supplies authorization. Evidence Navigator ranks modelled gaps by distinct units whose state can change, then shipped impact and stable gap ID. Overlapping impacts cannot be summed.

```mermaid
sequenceDiagram
  participant U as Dashboard
  participant R as Resolver
  participant K as KVS
  participant E as Engine
  U->>R: Investigate exact lot
  R->>K: Read configuration, dataset and revision chain after access checks
  alt No saved revision
    R->>E: Classify and rank
    R->>K: Insert baseline once
  else Existing chain
    R->>E: Validate saved classification
  end
  R-->>U: Visible snapshot and coverage warnings
  U->>R: Simulate candidate at saved revision
  R->>E: Recompute on a copy
  R-->>U: Before, after and changed IDs
  opt Reviewer confirms physical evidence
    U->>R: Candidate, reason and expected head
    R->>E: Validate transition and compute new snapshot
    R->>K: Insert next revision only if absent
    R-->>U: Saved revision or conflict requiring refresh
  end
```

## Storage and concurrency

| Key | Invariant |
|---|---|
| `data:v1`, `config:v1` | Write compact physical seed before publishing mapping. Identical replay preserves history. Conflicting configuration is rejected. |
| `rev:<investigation>:<number>` | Immutable parent-linked snapshot with classification intervals, ranking, source versions, rule version, reason, actor and timestamp |
| `preview:<opaque token>` | Caller and installation bound, valid for five minutes with a ten-minute storage TTL |
| `action:<identity>`, `result:<identity>` | Permanent claim and separately verified Jira result |

`PlatformStore` uses create-only writes, a 128 KiB record budget and direct reads of consecutive revisions up to eight. The head is derived. Missing links, foreign installation IDs and inconsistent checksums fail closed. Canonical JSON sorts object keys and preserves array order to tolerate KVS reordering. Checksums detect corruption but cannot authenticate a privileged storage writer.

`simulate` accepts an admissible gap and candidate against an exact revision. It writes nothing. `commitEvidence` requires reviewer eligibility under the configured policy, explicit confirmation, a reason and the expected head. Competing writers cannot both insert the same revision. A stale client reloads before a new human decision.

## Jira action lifecycle

1. The server derives a plan from a saved subject and project. It validates access, permissions for creation, eligibility and a standard issue type. The preview shows the outbound fields. Confirmation must match the stored caller, token and action.
2. A logical key covers investigation, revision, subject, action type and project, independent of user and token. Only an unambiguous new reservation owner can attempt creation after final checks. There is at most one automatic create attempt per identity.
3. A prior or uncertain claim goes to reconciliation. Verify a known issue or search within the project by exact correlation label. Recheck visibility, ID, key, project, type, summary, labels and normalized description digest. Save a single verified result. No match may be pending. Conflicting, inaccessible or ambiguous results require manual review.
4. A historical reservation may receive a reconciliation-only preview. The old RecallIQ renderer remains part of the integrity contract. Jira and KVS do not share a transaction. Never delete claims or retry creation blindly. See [action design](Phase6D.md).

## Native Rovo

`tracerivet-analyst` invokes exactly three GET actions. Scope reads `history` and `status`. Batch uses `explain` and `history`. Outcome comparison uses `history` and `simulate`. Historical selection is explicit in the launcher prompt. Scope can default to head. Batch and outcome calls require a revision.

| Action | Grounding |
|---|---|
| `tracerivet-explain-scope` | Saved counts, locations, gaps, head and coverage |
| `tracerivet-explain-batch` | Exact batch trace, permitted context and candidates |
| `tracerivet-compare-outcomes` | Bounded hypothetical outcomes for one gap |

The adapters validate declared inputs, strip undeclared runtime metadata such as `orgId` and ignore payload context for identity. Only the runtime principal conveys the caller. Responses project bounded fields and omit audit IDs. The language model can vary in phrasing. It has no setup, creation or commit action. Compare all narrated counts with saved data.

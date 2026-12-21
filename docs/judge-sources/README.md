# Judge source templates

Four synthetic documents make the TraceRivet evidence chain reproducible on a fresh Jira and Confluence site. Copy each file's text exactly, one field per line. The parser in `src/platform/documents.ts` recognises only exact `Label: value` lines; prose around them is ignored.

| File | Atlassian record | Required destination |
|---|---|---|
| `DEF-01.txt` | Jira defect issue | Jira issue description |
| `SOP-01.txt` | SOP-01 | Confluence page |
| `DEV-042.txt` | DEV-042 deviation | Confluence page |
| `CO-017.txt` | CO-017 change order | Confluence page |

These identities are logical fixture identities, not site resources. Every judge site has different Jira keys and Confluence page IDs; discover them on your own site as described in [JUDGE_SETUP.md](../JUDGE_SETUP.md).

The templates contain no manufacturer data and no real approvals. `QA-01` and `ENG-02` are fictional role references. The approver annotation `(fictional fixture identity)` is allowed by the parser and is not part of the identity it stores.

The four templates were parsed with `parseStructuredDocument` and checked against `documentaryExpectations()` in `src/platform/demo.ts` during Phase 10A. All four matched their expected kind, part, supplier, lot, assembly and batch. Re-run the app's tests after changing any template.

# PR Template

```
## What & why
<2–4 sentences. Link ticket: EGM-nn.>

## Doc conformance
- Governing doc(s): <links>
- Deviations from docs: <none | listed with rationale — a deviation without a decision-log entry blocks merge>

## Testing
- [ ] Unit/integration tests for new logic
- [ ] If LLM-touching: truncated-response fixture passes salvage path; schema validation asserted
- [ ] If retrieval-touching: query strings asserted in provenance
- [ ] If UI-touching: screenshot vs M0/current reference attached

## Eval
- [ ] Ran `egm eval` (from M2 onward) — results delta pasted below, regression explained or fixed
- [ ] N/A because: <reason>

## Risk & rollback
Blast radius if wrong; how to revert.
```

Review priorities, in order: (1) does it violate a reliability rule, (2) does it silently drop records anywhere, (3) does it match the governing doc, (4) code quality.

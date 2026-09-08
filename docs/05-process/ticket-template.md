# Ticket Template

```
Title: EGM-nn · <imperative summary>
Milestone: M1 | M2 | M3 | M4        Size: S | M | L
Docs: <link to the governing doc section, e.g. 01-architecture/retrieval-layer.md#synonym-expansion>

## Context
One or two sentences: why now, what breaks or stays broken without it.

## Scope
What changes. Explicitly list what is OUT of scope if adjacent work is tempting.

## Acceptance criteria
- [ ] Observable behavior 1 (testable, not "works correctly")
- [ ] Observable behavior 2
- [ ] Reliability: schema validation / salvage / error-class mapping present where LLM or upstream calls are touched

## Eval impact
Does this plausibly move a metric? Which one, which direction? "None" is a valid answer but must be stated.
```

Rules: every ticket links its governing doc; if no doc governs it, either write the doc delta first or question the ticket. AC describing internal implementation instead of observable behavior gets rewritten.

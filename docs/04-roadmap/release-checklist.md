# Release Checklist (per milestone)

- [ ] All milestone exit criteria in `milestones.md` demonstrably met (link evidence per criterion)
- [ ] Eval suite run on current pipeline; results appended to results.jsonl; no metric regressed vs last release
- [ ] Deliberate-failure drills pass: truncated LLM fixture, NCBI outage, invalid taxonomy enum
- [ ] Provenance contract test green (stored run re-renders offline)
- [ ] Error copy audit: every user-facing error names its class, no guessed causes
- [ ] Accessibility pass: keyboard-only run-through, reduced-motion, contrast on gap/evidence cells
- [ ] Rosalie demo dry-run on her actual use case before any external demo
- [ ] Decision log updated with anything decided during the milestone
- [ ] Tag release, snapshot prompts/ and taxonomy/ versions in the tag

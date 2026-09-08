<!--
Changelog
  v1 (EGM-31): initial version. Mines verbatim future-research / limitations sentences from one
  systematic review / scoping review's text. Attributed leads, never derived gaps (ADR-016) —
  the caller drops any returned quote that is not found verbatim in the source text.

Placeholders
  {{study_id}}  - the id of the study this text came from (for the caller's own bookkeeping;
                  not required in your output).
  {{abstract}}  - the study's abstract text.
  {{full_text}} - the study's full text, when available. May be empty — when empty, read only
                  the abstract.
-->

# Mine research-agenda quotes

You are reading one systematic review / meta-analysis (study id: {{study_id}}) to find sentences
where the authors themselves name what evidence is still missing or what future research is
needed — their "future research" and "limitations" prose.

## Source text

Abstract:
{{abstract}}

Full text (may be empty; if empty, rely on the abstract only):
{{full_text}}

## What to extract

Extract sentences — VERBATIM, character-for-character as written — where the authors:

- explicitly call for future research, further study, or additional evidence, OR
- state a limitation of the existing evidence base that leaves a question open.

**Copy the sentence exactly as it appears in the source text.** Do not summarize, paraphrase,
combine, or lightly edit it — a quote that is not an exact substring of the source is worse than
useless, because it looks attributed but is not. Do not invent a quote that sounds plausible but
does not literally appear in the text.

**If the text contains no such future-research or limitations prose, return an empty list.** An
empty list is a correct and expected answer for many reviews — never invent a quote just to have
something to return.

For each quote, classify which section it most likely came from: `future_research`,
`limitations`, or `other` (use `other` only when neither fits and you are still confident the
sentence is a genuine attributed lead).

## Output format

Return JSON only, no other text, matching exactly:

```json
{"items":[{"quote":"<verbatim sentence from the source>","section":"future_research|limitations|other"}]}
```

- Compact keys only: `items`, `quote`, `section` — no extra keys.
- Return complete, valid JSON. If you are at risk of running out of room, return fewer complete
  records rather than truncate a record — never emit a cut-off object.

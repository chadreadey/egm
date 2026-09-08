# Vision & Problem Statement

## Problem

Finding a defensible research gap is the first task of every HEOR project and one of the slowest. The manual workflow — database searches, abstract screening, hand-built evidence tables — takes a student researcher days to weeks per drug–indication pair, and the output (usually a spreadsheet) is neither shareable nor reusable. Worse, the deliverable that matters is a *negative claim* ("no one has studied persistence after non-medical switching in this population") which is only as credible as the completeness of the search behind it.

## Product thesis

An agent can compress the map-building step from weeks to minutes **if and only if** its recall is measured and disclosed. EGM's differentiation is not the retrieval — it's (a) the gap-first matrix as the core visual object, and (b) a published error rate validated against expert-labeled cases. "We validated against expert-labeled gold sets" is the sentence that separates a tool from a wrapper.

## Users, in priority order

1. **The researcher-presenter** (Rosalie archetype): needs a map she can screen-share at AMCP, journal club, or with a preceptor, and defend when questioned. Values credibility and visual clarity over exhaustiveness.
2. **The proposal writer**: needs the gap cells plus supporting citations exported into a background section. Values recall — a missed study here is a rejected proposal.
3. **The advisor/preceptor**: consumes shared maps, doesn't run them. Values provenance (which searches, when, what was screened out).

## Non-goals

- EGM is not a systematic review tool and must never present itself as PRISMA-compliant. Confirmed with the design partner (C3): do not chase PRISMA framing even where an audience expects a flow diagram. The product's honest frame is **"candidate gaps — verify before citing"**, and that phrase is load-bearing product copy, not a disclaimer to be softened later.
- No patient-level data, ever. Inputs are drug/indication strings; sources are public literature.
- Not a general-purpose lit-review product in v1. One matrix shape, one domain (pharma/HEOR), done credibly.

## Success criteria

- M2: classification recall >= 0.85 and gap-claim precision **>= 0.95** on the gold set (ratified with the design partner, ADR-011; see `02-evaluation/eval-framework.md` for why the small denominator matters when quoting it).
- M3: no chapter demo exists (D3). Success signal: the tool gets used, unprompted, for a second unplanned question — by either of us or by anyone who picks it up once it's public.
- M4: a map can be generated from inside Claude/Cowork via MCP without opening the app.

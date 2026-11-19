# Decision Log (ADRs)

Append-only. Format: context → decision → consequences. Reversing a decision gets a new entry, never an edit.

## ADR-001 · Gap-first visualization
**Context:** Evidence heatmaps conventionally highlight where evidence is dense. Our user's deliverable is the absence. **Decision:** Empty cells get the loud treatment (amber hatch, GAP label); evidence recedes into teal alpha. **Consequences:** Signature design element; all future views (exports, MCP text rendering) must preserve gap-first emphasis. Validated by design partner at M0.

## ADR-002 · Separated 4-step pipeline over single mega-call
**Context:** M0 collapsed retrieve/screen/classify into one call — fast to build, impossible to debug or score per-stage. **Decision:** M1 separates retrieve (deterministic), screen, classify, synthesize; each independently inspectable and evaluable. **Consequences:** More calls and latency; in exchange, miss-attribution ("lost at screening") becomes possible, which the whole eval loop depends on.

## ADR-003 · Structured output treated as a breakable contract
**Context:** M0 demo failure: token-cap truncation mid-JSON at char 3053, surfaced with a misleading "timeout" message. **Decision:** Budgeted max_tokens with headroom, degrade-gracefully prompt instruction, JSON Schema validation on every response, salvage parser, re-ask-once-then-quarantine. Error copy must name the actual failure class. **Consequences:** Reliability layer is definition-of-done for all LLM-touching PRs (see pr-template).

## ADR-004 · Taxonomy is versioned data owned by the domain partner
**Context:** Outcome rows and design columns are domain judgment (does switch-back merit its own row?), not engineering opinion, and they will change. **Decision:** `taxonomy_vN.json` with definitions injected into prompts from the file; every map and gold case pins a taxonomy version. **Consequences:** Rosalie can revise semantics without code changes; taxonomy migration of gold sets is an explicit, owned task.

## ADR-005 · Web search for prototype retrieval; PubMed/CTG APIs from M1
**Context:** Web search shipped the M0 demo in a day but is irreproducible and hallucination-prone (FM-2). **Decision:** M1 retrieval is E-utilities + CTG v2 with logged query strings; web search demoted to grey-literature fallback with visually distinct records. **Consequences:** Reproducibility becomes a stated product feature; grey-lit tier concept enters the data model.

## ADR-006 · Eval gates shipping; strawman labeling de-risks the partner dependency
**Context:** M2 is calendar-gated on a volunteer partner's labeling time during rotations/recruiting season. **Decision:** Gap-precision >= 0.90 gates M3; builder pre-labels one gold case as a correctable strawman; harness engineering proceeds against the strawman immediately. **Consequences:** M2 critical path is Rosalie's review time only, not her from-scratch time; targets can be re-ratified with her, but only consciously and logged here.

## ADR-007 · Taxonomy v1 ratified; immunogenicity promoted to its own row
**Context:** ADR-004 made the taxonomy partner-owned data. The v1 review put five questions to
the design partner: SWB vs PER, splitting SAF, a qualitative column, ECON's status, and whether
an SLR suppresses a gap flag. **Decision:** SWB stays a distinct row; **immunogenicity (IMM)
splits out of SAF into its own row** (8 rows total); no qualitative column in v1; ECON stays a
distinct column; **an SLR never suppresses a gap flag in a primary-evidence cell** — gap
detection ignores the SLR column when evaluating primary-evidence cells. **Consequences:** SAF
and IMM definitions must be mutually exclusive or classification double-counts across rows;
matrix gap detection is no longer a uniform "count == 0" over all columns and needs an explicit
primary-evidence column set; the M0 artifact's 7-row layout is now stale as a visual reference
for row count only (all other design language still governs).

## ADR-008 · Population is a first-class distinction (pediatric vs adult, US vs non-US)
**Context:** The v1 review established that "studied, but only in adults" and "studied, but only
outside the US" are gaps this audience needs to see — a US managed-care reader cannot act on
ex-US-only evidence, and pediatric applicability does not follow from adult data.
**Decision:** Population is a required v1 distinction, not a later addition. **Mechanism is
deliberately not decided in this entry** — see `00-product/open-questions.md` A6; the choice
between a third matrix axis, run-level scoping, and per-cell coverage badges gets its own ADR.
**Consequences:** `Study` gains population fields; the gold-set labeling protocol must capture
them per study *before* labeling starts, or gold cases need re-labeling later; gap detection
becomes population-aware. Deferring the mechanism does not defer the data capture.

## ADR-009 · Population expressed as per-cell coverage badges, not a third axis
**Context:** ADR-008 required pediatric-vs-adult and US-vs-non-US to be distinguishable but left
the mechanism open. Three candidates: run-level scope filter, per-cell coverage badges, faceted
small-multiple matrices. **Decision:** per-cell coverage badges. The matrix stays one 8x6 object;
each filled cell carries markers for the populations its studies actually cover, and a cell
covered only partially renders as a distinct third state between full evidence and full gap.
**Rejected:** run-level scoping, because "studied only in adults" would then never appear in a
single view — which is precisely the gap the design partner asked to surface; and faceting,
because splitting a thin biosimilar literature four ways makes nearly every cell empty, diluting
the gap signal the product depends on. **Consequences:** a third cell state enters the design
language (ADR-001's two-state gap-first grammar is now three-state, and the amber/teal hierarchy
must absorb it without losing gap primacy); `Study` gains `population` and `geography`;
classification must extract both; gap detection and gap-precision scoring become
coverage-aware — a partially covered cell is neither a clean gap nor clean evidence and must be
scored explicitly rather than falling through to one side.

## ADR-010 · Economic models do not suppress gap flags; empty claims cells are named "payer gaps"
**Context:** ADR-007 (A5) established that a systematic review never covers for missing primary
evidence. A4-b asked the same of economic models: is a cost row holding three budget-impact
models and zero claims analyses studied, or a gap? **Decision, from the design partner:** it is a
gap — and specifically a *payer gap*. Two consequences follow. (1) The primary-evidence column
set used by gap detection is **RCT, COH, CLM, XS**; SLR and ECON are non-suppressing columns —
evidence can sit in them, but never prevents a gap flag in the primary-evidence cells of that
row. (2) **"Payer gap" enters the product vocabulary** as a named gap type: an outcome row whose
claims/administrative-database cell is empty, regardless of how much randomized or cohort
evidence sits beside it. For a managed-care audience, claims evidence is the decision-relevant
evidence; an outcome studied exhaustively in trials and never in claims is unresolved *for a
payer*, and the tool should say so in those words. **Consequences:** the CLM column acquires
status the other columns do not have, which is a deliberate domain bet, not a symmetry bug —
the primary user is a managed-care pharmacist. Gap narratives (step 4) should name payer gaps as
such. Open: whether payer gaps get distinct visual treatment in v1 or only distinct language.

## ADR-011 · Gap-claim precision target raised to 0.95; sparse gold case dropped
**Context:** ADR-006 set gap precision >= 0.90 as a draft. Asked directly what false-gap rate she
would tolerate in a manuscript, the design partner answered **95%**. Separately, the sparse third
gold case was dropped from scope. **Decision:** the M3 gate is gap-claim precision >= 0.95 on the
pooled gold set; two cases, not three. **Consequences:** the bar rose while the evidence base for
clearing it shrank — deliberate, but it means the number is measured on ~40–90 gap cells, where
0.95 permits only two to four false gaps total and is statistically indistinguishable from 0.90.
Every quotation of the metric must carry raw counts, never a bare percentage. Dropping the sparse
case also leaves **over-claiming entirely unmeasured**: nothing in the eval detects the tool
asserting evidence that does not exist. That absence is now a required line in the product's
disclosure, not a footnote. If the 0.95 gate proves unreachable, re-ratify here rather than
quietly reporting against 0.90.

## ADR-012 · Taxonomy rows carry applicability; v1 ships a biologics profile
**Context:** Taxonomy v1 was derived from a biosimilar-switching use case, and two of its eight
rows are drug-class-specific: immunogenicity is meaningless for a small molecule, and
switch-back describes biosimilar substitution rather than generic substitution. Applied
unchanged to, say, metformin, the immunogenicity row would be empty in every column and the
matrix would render an entire row of confident gaps that are not gaps but category errors —
FM-1 manufactured by construction rather than by retrieval failure. **Decision:** each taxonomy
row gains an `applies_to` condition (drug class / modality). Rows that do not apply to the drug
under study are **suppressed from the matrix entirely — never rendered as empty cells.** The
taxonomy file ships as a profile; v1 authors the biologics/biosimilar profile only.
**Consequences:** the architecture was always drug-agnostic (rows are data, injected from file),
but the *content* is not, and this is the mechanism that keeps that honest as the tool moves
beyond biologics. A small-molecule profile is a data authoring task requiring domain review, not
an engineering task. Determining drug class per run is a new step (RxNorm/ATC lookup, already a
dependency via EGM-7). Until a profile is validated for a class, the disclosure line governs.

## ADR-013 · A run covers all indications; indication is a coverage facet
**Context:** Molecules like adalimumab and infliximab carry ten-plus indications and their
switching literature crosses them, so restricting a map to one indication misrepresents the
evidence base. **Decision:** a run covers **all indications** of the drug. Indication therefore
joins population and geography as a **coverage facet** (ADR-009): each study records the
indication it studied, each cell records which indications its studies cover, and a cell covered
by only some indications renders partial rather than filled. **Rationale:** aggregating
indications without tracking coverage is the population failure at larger scale — rheumatology
evidence would fill a cell and make the gastroenterology question look studied, producing a
confident false *non*-gap that no gap-precision metric would catch, because the cell is not
claimed as a gap at all. **Consequences:** the run input is now drug + optional context, with
indication derived rather than supplied; the set of a drug's indications must come from a
source of truth (FDA labeling via DailyMed / Purple Book, alongside the RxNorm dependency
already in EGM-7) rather than from the model, or the denominator of "which indications are
covered" is itself a hallucination; grey-literature congress sources must span every specialty
the drug is indicated in (already required by B6); and gold-set labeling records indication per
study. Coverage badges now carry three facets — population, geography, indication — which is the
practical limit before the cell becomes unreadable.

## ADR-014 · Feasible-design constraint is audience-dependent, not global
**Context:** C1 established that the design partner has no licensed database access, and the
synthesis step was constrained accordingly — propose only designs runnable without one. That
constraint was then found to be false for the builder: Columbia's Data Platform carries the
MarketScan Commercial, Medicare and Medicaid collections, Benefit Plan Design, Redbook, and
IQVIA IMRD (see `03-engineering/data-resources.md`). **Decision:** the feasible-design set is a
property of *who will run the study*, not a global constant. Synthesis takes an explicit
`analyst_context` (available datasets) and proposes only designs executable within it; the
default remains the no-licensed-access set, because that is the more restrictive and the more
common case. Each gap narrative names the dataset it assumes. **Consequences:** the same map
yields different research questions for different people, which is correct but must be visible —
a narrative generated under Columbia access, read by someone at UNC, is a proposal they cannot
execute. Run provenance records the analyst context so a stored map is interpretable later.
**Unverified dependency:** none of the Columbia access has been tested end to end; catalog
metadata is public, the data is not. Treat the capability as provisional until a query has
actually run. **Partnership consequence, non-technical:** if the design partner is first author
on the evaluation poster, and the studies the tool proposes require data only the builder can
reach, authorship and execution have quietly come apart. Worth naming explicitly rather than
discovering at submission.

## ADR-015 · Free public data only; analyst context is a free-text note (supersedes ADR-014)
**Context:** ADR-014 made the feasible-design set audience-dependent and added a structured
`analyst_context` to `MapRun` after surveying licensed databases available institutionally. That
was disproportionate to the need — the entire requirement is a variable in one prompt — and it
pointed the project at patient-level licensed data, which `00-product/vision.md` rules out as a
non-goal. **Decision:** proposed designs assume **free, public data only**. The run carries a
free-text `analyst_note` instead of a structured dataset list. Proprietary claims and EHR
resources are out of scope for the tool and for its proposed designs. **Consequences:** the
security surface stays minimal and HIPAA stays out of scope; no data use agreement governs
anything here; the same map yields the same research agenda for anyone reading it, which for a
project meant to be published openly is the right default. ADR-014's closing note about
authorship and execution coming apart is also void: authorship is settled (`partnership.md`) and
was never the point of the project.

## ADR-016 · Validate step 8 first; build toward steps 4–9 as the product
**Context:** Reconstructing the design partner's actual workflow (`00-product/research-workflow.md`)
showed the tool serves step 8 of nine — *verify this gap* — while her laborious weeks were spent on
steps 4–7: choosing an outcome, shortlisting drugs, choosing an indication. **Decision:** the
long-term product replicates the whole workflow, and steps 4–9 are what would be sellable to
researchers; the build order is nevertheless **step 8 first, validated, then expand.** Rationale:
every upstream step consumes step 8's output, so a gap *finder* built on an unvalidated gap
*verifier* produces confident errors at scale rather than one at a time — and the eval framework
works only because the current claim is narrow. **Carried into the first build (cheap halves
only):** (a) mine "future research" and "limitations" prose from reviews we already retrieve —
these are *attributed leads*, not derived gaps, and are kept structurally separate from gap
claims and excluded from gap-precision scoring; (b) make the data model plural in its subject
from day one — a run has `subjects[]`, not `drug` — even though M1 only ever populates one,
because step 5 (one outcome across many drugs) is the same matrix function with transposed
inputs and is expensive to retrofit. **Deliberately deferred:** actually building cross-drug
maps, outcome selection, and indication ranking. **Consequences:** steps 4–7 produce rankings
and shortlists, which are far harder to evaluate than gap precision — the current gold set does
not cover them and a second kind of measurement will be needed before any of that ships.
Separately, "sellable to researchers" reverses the personal-use premise (D3) that justified
deferring auth, hosting and share links in M3; not urgent, but those deferrals are now
provisional rather than settled.

## ADR-017 · No orchestration framework; Anthropic SDK direct with a thin wrapper
**Context:** The pipeline is a fixed four-stage sequence, not an agent loop — no planner, no
tool selection, no reflection (ADR-002). Frameworks such as LangChain offer provider
abstraction, chains, memory, agents and retrievers; this system uses one pinned provider, has
no memory, no agent loop, and retrieves via two REST APIs with no embeddings. **Decision:** call
`@anthropic-ai/sdk` directly through a ~50-line internal `callStructured()` wrapper. **Rationale:**
the structured-output contract (ADR-003) needs raw response bodies for salvage parsing,
per-batch token-budget math, and re-ask-once-then-quarantine driven by validator output — an
abstraction layer between us and the response is something to fight, not use, precisely where the
system is most fragile. **Revisit condition:** the eval diff report attributes recall misses to
query *formulation* (not synonyms) — that is the evidence for a bounded query-refinement loop,
which would still not need a framework.

## ADR-018 · Three cache layers; the eval variance harness bypasses the LLM cache
**Context:** Target p50 under 90s; the M2 iteration loop re-runs the same cases constantly.
**Decision:** (1) query cache `(source, query_string) → hits`, 7 days; (2) **study-level result
cache** `(study_id, prompt_hash, taxonomy_version, model_id) → result` — screening and
classification run at temperature 0 so the result is deterministic per key; (3) prompt caching on
the injected taxonomy block, which is identical across every batched call. Batches within a stage
run concurrently under a rate-limit bound. **Consequence that must not be forgotten:** the variance
harness (EGM-16) runs each LLM step 3x to measure nondeterminism; against the result cache it
would measure the cache and report zero variance. The cache exposes an explicit bypass, and the
harness must use it.

## ADR-019 · Named provider profiles, per-run selection, per-profile throughput
**Context:** The first live runs (2026-09-08) were made against a free hosted tier. Three things
surfaced. (1) The profile-prefixed provenance label (`kimi-groq/moonshotai/kimi-k2-instruct`) was
being sent to the provider as the request model — a 404 on every batch; the label and the request
string are different values and the type now carries both. (2) Groq had removed Kimi K2 from its
catalogue within weeks of launch: the "hosted open-weight models rotate underneath you" risk in
ADR-017 was observed, not hypothetical. (3) Groq's free tier is 8,000 tokens/minute; default
batches of 12 with concurrency 4 exhausted it instantly and the pipeline *quarantined* the 429s as
if they were validation failures. **Decision:** providers are named profiles (`groq`, `claude`,
`openai`, `custom`), selectable per run from the UI and recorded in provenance as
`<profile>/<model>`; each profile carries throughput hints (batch size, concurrency, optional
tokens-per-minute) that the orchestrator honors and that a token-bucket enforces before the
provider has to; 429/5xx/timeout on model calls are retried with provider-stated waits honored,
and 413 splits the batch — quarantine is reserved for output that failed validation twice
(ADR-003), never for transient limits. The Groq profile's model is env-overridable
(`EGM_GROQ_MODEL`) precisely because its catalogue is not stable. **Consequences:** a free-tier
run is slow (~100–120k tokens paced at 8k/min ≈ 13–15 min) but completes; provenance now records
`model_retries` and the throughput a run used, so a slow run is explainable after the fact.

## ADR-020 · Benchmark on frontier models; cheap models only for smoke tests
**Context:** The first hosted runs used `gpt-4.1-mini` to keep testing cheap. **Decision (builder):**
default profiles are Claude Sonnet 5 (`claude`), Claude Opus 5 (`claude-opus`) and GPT-5 (`openai`);
anything smaller is a smoke-test tool, not a benchmark. **Rationale:** the eval's headline numbers
(retrieval recall, gap precision) are only meaningful against the model class the product would
ship with; a cheap-model result is neither a floor nor a ceiling for that. Model strings stay
env-overridable per profile and are pinned into `MapRun.model_id`. **Also recorded from the first
hosted run:** the image shipped without `prompts/` (excluded by `.dockerignore`), and the queue's
crash path updated the DB without emitting an SSE event — the user saw a progress bar that never
moved. Both fixed; the server now refuses to boot without its runtime files.


## ADR-021 · Investor persona dropped; monitoring is core after the MVP
**Context:** The R&D financing chain map (`00-product/rd-financing-chain.html`) was drawn from
the Rosalie interview and then checked against primary sources by three adversarial research
passes plus an independent Codex audit (`00-product/rd-chain-verification-findings.md`,
`00-product/drug-development-map-audit.md`). Both audits found that buyout private equity never
sees clinical-stage assets, and that the specialist funds which do underwrite probability of
approval and revenue forecast, not evidence gaps. The investor lens had come from where money
enters the chain, which turned out to be a separate question from where evidence analysis gets
done. **Decision:** the investor and private-equity persona is dropped from EGM's scope.
Evidence-change monitoring (trial phase, coverage, policy alerts) is retained as part of the core
offering but is not in the MVP. **Consequences:** `vision.md`'s user list is unchanged (it never
carried an investor); the map's "where EGM sits" section and open-question list are updated;
monitoring is parked in the backlog under later/ with this ADR as its justification; the map
keeps its money-in track because it still explains who does diligence on evidence at each stage,
but money-in is no longer read as a user signal.

## ADR-022 · Three gap-cell states; an existing review is appraise-and-update, never a suppressor
**Context:** The formal evidence-gap-map method (Campbell, 3ie) distinguishes absolute gaps (no
primary studies) from synthesis gaps (studies but no review), shows study count and design in the
cell, and treats an empty cell as a candidate that a stakeholder pass prioritises. Both audits
also refuted the interview claim that an existing meta-analysis makes a question a "no-go": about
half of systematic reviews are out of date within six years, so the norm is appraise (AMSTAR 2)
and update. **Decision:** the matrix will carry three cell states — absolute gap, synthesis gap,
evidence present — with study count and design visible per cell; an existing review annotates a
cell "appraise and update" and lowers its priority without suppressing the gap flag. This extends
ADR-010 and open-question A5 (a systematic review never suppresses a gap flag) rather than
reversing them. Ticket EGM-33. **Consequences:** gap-claim precision scoring must define which
states count as a gap claim (absolute only, or absolute plus synthesis) before the gold set is
re-scored; the frontend legend gains a state; the "candidate gaps — verify before citing" frame
now has a concrete mechanism behind it.

## ADR-023 · Password protection means a login page with a session cookie, never HTTP Basic Auth
**Context:** Both the product (`egm` service on Railway) and the shared R&D chain map were first
protected with HTTP Basic Auth, which shows the browser's own username/password dialog. The owner
rejected it on sight for the map and again for the product: it looks broken, it cannot explain what
the page is, and it cannot show an error. The map now uses a small landing page plus a signed
session cookie (`00-product/rd-map-site/server.js` and `login.html`). **Decision:** anything we
password-protect uses that pattern, and Basic Auth is retired as a user-facing mechanism. The
standard: (1) an unauthenticated GET serves a styled landing page in the product's own design
tokens, with the page name, a one-line description, a password field, and a single button; (2)
POST compares the password with a timing-safe check against an environment variable and sets an
HttpOnly, Secure, SameSite=Lax cookie carrying an HMAC token derived from the password, so
rotating the password logs everyone out; (3) a wrong password re-renders the page with an inline
error; (4) a per-IP attempt limiter; (5) `/logout` clears the cookie; (6) the health-check route
stays open; (7) a valid Basic `Authorization` header may still be accepted for scripted or MCP
clients, but no browser should ever see the dialog. **Consequences:** the product's login is
rewritten to this pattern using the existing `EGM_BASIC_AUTH_*` variables so Railway config does
not change; the reference implementation lives in `rd-map-site/`; any future protected surface
(share links in M3, the MCP quickstart in M4) copies it rather than inventing a new one.

## ADR-024 · Minimal reasoning for screening and classification; provider per stage is measured, not assumed
**Context:** Moving the OpenAI profile to GPT-5 exposed two things. Reasoning models count hidden
thinking against the output cap, which starved every screening batch of a run on September 14
(fixed in egm commit ef0a6f3: an `effort` hint per stage and a reasoning allowance on the cap).
And before committing to a routing policy the team asked whether published evidence favours
OpenAI or Anthropic for this work. A research pass over 2023–2026 screening studies
(`02-evaluation/model-routing-evidence.md`) found eight head-to-head comparisons that flip
direction between papers; prompt and threshold effects far larger than vendor effects
(sensitivity 49% to 98% from prompt optimisation alone; between-review variance exceeding
between-model variance); no study of an outcome-domain × study-design matrix or of gap-claim
precision; and nothing testing Sonnet 4.5 or 5. **Decision:** (1) screening and classification
request minimal reasoning on reasoning models, because they are per-record lookups where hidden
reasoning adds cost and latency without accuracy anyone has measured; synthesis keeps the
provider default. (2) Vendor choice per stage is an empirical question answered on the gold set
with the variance harness, never by external benchmarks. (3) The working routing hypothesis to
test, not to ship: a cheap tier with a sensitive prompt for screening, ideally two heterogeneous
models with an any-include union and human review of the disagreement set; one mid-tier
structured-output model for classification; a second high-effort model confirming a cell is
empty before it is flagged as a gap. **Consequences:** EGM-34 adds the measurement: per stage and
model, Lost Evidence (1 − sensitivity), full confusion matrices, MCC at a 10:1 false-negative
weighting, bootstrap intervals, at least five repeats per configuration, an effort sweep
(minimal, low, medium), a prompt inclusion-bias sweep, pinned model snapshot IDs, and cost per
1,000 abstracts. Risk to watch: OpenAI's own guidance says minimal reasoning is more
prompt-sensitive than higher levels, so the effort sweep is not optional and minimal may lose to
low on recall. The pricing table in the evidence file is dated 2026-09-14 and must be re-read
before any cost claim is repeated.

## ADR-025 · No hand-added drug names; the gold-set drugs get no help other drugs lack
**Context:** `expandDrug` carried a hand-written table of company development codes with two
entries: "ABP 501" for adalimumab and "ABP 654" for ustekinumab. Those are the gold-set
molecules (`02-evaluation/gold-set-spec.md`: case 1 is ustekinumab, case 2 adalimumab or
infliximab), and the EGM-7 acceptance criterion named "ABP 654", so the table is what made that
criterion pass. No other drug among the ~440 in the
fixture had a code. Every score on the gold set therefore described the pipeline plus help that
a user searching any other drug does not get. **Decision:** the table and the `codes` field are
removed. Fixture-only expansion returns exactly the names the fixture holds for a family, for
every family, and a test asserts that over the whole fixture rather than over named drugs. A
name may enter expansion only from a source that covers all drugs alike (the fixture, RxNorm).
**Consequences:** ustekinumab and adalimumab queries, and the name list given to screening, no
longer contain the codes. Measured on PubMed on 2026-09-30: "ABP 654" matches 7 records, all of
which also name ustekinumab; "ABP 501" matches 52, of which 1 does not name adalimumab — so
retrieval loses at most one record. The EGM-7 acceptance criterion drops "ABP 654". Any gold-set
run made before this change included the codes and is not comparable term-for-term with runs
after it. **Revisit condition:** the eval diff report attributes a miss to a record that names a
drug only by its development code — then add codes from a source covering every drug, never by
hand for the drugs under test.

## ADR-026 · Retrieval cap is a fixed, logged input, not a model decision
**Context:** Retrieval fetched one page of 20 per query and reported the page as the result set;
the stored ustekinumab run matched 214/122/52 on PubMed and 290 on ClinicalTrials.gov and
screened 20 of each, with the panel showing "20" for the registry query because `totalCount`
was never requested. Results were also unordered (CTG) or most-recent-first (PubMed), so the 20
were not even the best 20. The question raised in design was whether an agent should choose the
ceiling per query or per run. **Decision:** A fixed per-query cap (default 300,
`EGM_RETRIEVAL_CAP`), relevance sort on both sources, and `fetched_count` + `cap` recorded on
every `ExecutedQuery`. Two causes of a short fetch are derived, never stored, and never
reported as each other (FM-7): *capped* (`hit_count > cap`) and *unread* (matched inside the
cap but not readable into a Study); both are shown in text on the provenance panel. No model in the loop: a model-chosen cap makes the candidate set
unreproducible from the logged queries, cannot be swept against the gold set, and has no
pre-fetch signal `hit_count` does not already carry. **Consequences:** Screening cost scales
with real match counts (~250 candidates for the demo case, ~15 s at current throughput).
The number is a guess until EGM-39 sweeps it against the gold set. Adaptive stopping by
screening yield — the principled "decide per query" — is EGM-38, gated on M2, and would merge
the retrieve/screen boundary this ADR leaves intact. Pre-EGM-37 runs render Fetched as "—";
pre-EGM-37 cache entries refetch once. Verified 2026-09-29 against ground truth taken directly
from both sources for natalizumab and tocilizumab (exact id sets); the first pass found NCBI
Bookshelf records (`<PubmedBookArticle>` — HTA reports) dropped at parse, now read.

## ADR-027 · A run can be scoped to drug roles; the scope is a sheet row, not a prompt
**Context:** The tamoxifen run of 2026-10-11 asked for "studies where tamoxifen is the primary
comparator not the intervention". `context` was stored and never read; the screener had already
tagged 100 included records `drug_role: comparator` and nothing used it. **Decision:** an optional
structured `drug_roles` input, enforced by screening-sheet row S-08 after every other row, on the
persisted observations. Free-text `context` stays a recorded note and the UI says it does not
filter. Presets keep every role a study of that kind can carry (FM-3): Comparator = comparator +
one_arm_of_many; Studied drug = everything except comparator; Comparator arm only = comparator
(strict, offered after the 2026-10-13 tamoxifen run, where 419 of the comparator-scoped records
were one_arm_of_many and only 194 comparator). A scoped run's evidence base names
the scope, never renders COMPLETE, and tells synthesis that absence must be stated for that role
only. **Consequences:** no extra
model call and no cache invalidation; a scope change re-derives verdicts from stored
observations. Parsing free text into a scope is deliberately not done: a model-read scope is not
reproducible from the logged input.

## ADR-028 · The taxonomy subject is resolved per run and recorded on the run
**Context:** M1 hardcoded `{ modality: "biosimilar", has_substitutable_alternative: true }`, so a
small molecule rendered Immunogenicity and Switch-back rows; two of the tamoxifen run's three gap
narratives were about them. ADR-012 named per-run drug class as the missing step. **Decision:**
`resolveSubject` uses only names we already hold. Biologic signal: an FDA-suffixed name or a USAN
`-mab`/`-cept` stem (a suffix alone is not a biosimilar: originators carry one since 2017, e.g.
risankizumab-rzaa). Biologic signal + at least two distinct brands → biosimilar (substitutable);
biologic signal alone → biologic; no signal → unknown, which suppresses every modality- or
substitution-conditioned row. Brands never count without a biologic signal. The subject and its `basis` are stored as `MapRun.taxonomy_subject`;
`subjectForRun` rebuilds older runs with the legacy biosimilar subject. The UI names omitted rows.
**Consequences:** M1 biologics are unchanged. Small molecules lose Switch-back until a
small-molecule profile is authored (ADR-012), which is a domain task, not engineering.
`packages/eval` still scores with its own fixed subject; moving it lands with an eval re-baseline.

## ADR-029 · Outcome rows carry authored PubMed vocabulary; only applicable rows are searched
**Context:** Queries ANDed the drug with row labels as exact phrases ("Clinical effectiveness"
matched 29 tamoxifen records; switch-back/safety 3), so empty cells partly reflected the query.
**Decision:** an optional, domain-owned `search_terms` PubMed clause per taxonomy row (MeSH +
title/abstract), falling back to the label phrase; rows suppressed for the subject are not
searched. v1 terms are builder-drafted and provisional; each was checked against PubMed's
`querytranslation` on 2026-10-13 (one HCRU MeSH form PubMed silently dropped was replaced).
**Consequences:** most PubMed queries now reach the 300 cap, roughly doubling candidates and
screening cost per run (tamoxifen: up to ~1,200 before dedup vs 563). Tuning the cap and group
size is EGM-39's sweep against the gold set.

## ADR-030 · The design column is derived from observations by a classification sheet
**Context:** classify.v1 asked the model for one design code. The taxonomy's own COH boundary says
"the DATA SOURCE decides, not the design", but the abstract the model reads calls a MarketScan
analysis a "retrospective cohort", so the one code fuses the study's wording with its data source
(FM-2's "claims study labeled cohort"). The prompt audit (F2) also found no precedence when two
columns fit: single-time-point claims could land in XS and fabricate a payer gap.
**Decision:** phase 2 of prompt-contracts-v2, design axis only. classify.v2 asks for five design
observations (randomized allocation, synthesises published studies, results modelled, data
source, follow-up) plus the study's own design words (`design_verbatim`). Code walks an ordered,
domain-owned sheet (`taxonomy/classify-sheet_v1.json`, first match wins, validated against the
loaded taxonomy, hashed into `prompt_hashes.classify_sheet`) to set `design` and `design_fit`
(exact / approximate / poor). When no row fits, the model's nearest code is kept with fit `poor`
and the study STAYS in the matrix: parking it would move evidence out of a cell and manufacture a
false gap (FM-3). That departs from the contract's "confidence capped low" and needs the partner's
ruling. `EGM_CLASSIFY_PROMPT=v1` restores v1. **Consequences:** a sheet edit re-derives stored
observations without a model call. Outcomes and facets are unchanged. The gain is unmeasured until
`pnpm eval:classify-gold` runs v1 against v2 with a real model on the ustekinumab gold case.

## ADR-031 · The retrieval cap defaults to the source's ceiling, not a budget
**Context:** ADR-026 set the per-query cap at 300 and called the number "a guess until EGM-39
sweeps it against the gold set." The sweep happened on 2026-11-18 with the search gold set
(`eval/search`, six published reviews, 128 included studies, run live from code). At 300, the
pipeline's own queries found 38 of 128 (30%); 30 further gold studies matched a query but sat
below the 300th place in relevance order, the single largest recoverable loss. Query hit counts
for the biologics in the set run from roughly 500 to 10,452. **Decision:** `DEFAULT_RETRIEVAL_CAP`
is 10,000, the maximum E-utilities will return for one esearch, so the pipeline is "capped" only
where the source itself stops. Rerun at that setting: 68 of 128 found (53%); 68 of 68 reachable
(100%); 68 of 74 with any database identifier (92%). The six indexed misses are three records the
outcome filters drop and three where the drug-name clause does not match (class-name-only indexing;
a drug present only as a comparator). The 54 studies with no identifier at all (conference
abstracts, HTA reports) are outside what a database search can return and are the next layer's
problem, not the cap's. `EGM_RETRIEVAL_CAP` stays as the knob for a cheaper run. **Consequences:**
Screening cost scales with the real match count: an infliximab run now screens on the order of
18,000 PubMed records across its four queries instead of 1,200, which is minutes of model time and
the real price of recall. The provenance panel's "capped" marker now means PubMed could not return
more, which is rare and worth a reader's attention. EGM-38 (adaptive stopping by screening yield)
is the principled way to spend less than the ceiling and is unchanged by this.

## ADR-032 · Screening concurrency is set from the provider's measured limits; Railway deploys from GitHub, gated on CI
**Context:** ADR-031 made a large biologic screen ~18,000 records; screening ran four model
calls at a time, so the stage took on the order of an hour, and the product needs live-demo
speed. The Anthropic key's rate-limit headers, read on 2026-11-19, allow 10,000 requests and
10M input tokens per minute; a 1,500-call screen is ~7.5M input tokens. The alternative,
stopping a relevance-ordered query early once includes dry up (EGM-38), was checked against the
search gold set: gold studies sit as deep as rank 8,265 of 10,452 with gaps of thousands between
hits, so yield is not a safe stopping signal on broad queries. Separately, production had not
deployed since 2026-10-26: the Actions deploy job's `RAILWAY_TOKEN` was invalid, and the repo
has since been connected to Railway directly. **Decision:** Claude profiles default to 32
screening calls in flight (`EGM_CONCURRENCY` still overrides; batch size unchanged at 12); no
adaptive stop. Railway's GitHub integration with "Wait for CI" is the single deploy path;
`.github/workflows/deploy.yml` is removed. **Consequences:** The largest gold-set drug screens in
minutes rather than an hour, with identical inclusions. Four queued runs at 32 each is 128 calls
in flight, still inside the request limit; a lower provider tier would show as retried 429s in
`timings.model_retries`, which is the signal to lower `EGM_CONCURRENCY`. EGM-38 stays open but
needs a better relevance signal than PubMed's before it is safe. Deploys now depend on a Railway
setting rather than a GitHub secret, and `deployment.md` says where to look when they stop.


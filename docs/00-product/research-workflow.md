# The Real Research Workflow

Reconstructed from two literature reviews the design partner produced, plus her narration of how
the SPAL project came together. This document exists because **the tool as specified serves
step 8 of a nine-step process**, and the labor she described is concentrated in steps 4–7.

## Two documents, two modes

The two workbooks are not two examples of the same thing. They are the same researcher at
opposite ends of a funnel, and their column sets differ accordingly.

**Divergent mode — `SPAL internship literature review.xlsx`.** 25 rows, columns:
`authors · title · link · objective/outcome · finding · Questions to ask a result`. Reading to
find out what to ask. Three rows aren't studies at all — they're parked ideas ("looking at HCRU
when medication is taken at an injection site vs subq"). The last column is where reading turns
into research questions: *"Does pregnancy make patients more adherent to spec… no don't like"*,
*"time to event question: when does something happen, and how does the risk pile up over time?"*
That column is the product of this mode. Everything else is raw material.

You can watch the funnel narrow down the rows: specialty-pharmacy adherence work by one
prolific author (rows 2–7) → healthcare resource utilization studies (rows 8–15) → biosimilar
switching, Crohn's, ustekinumab (rows 19–26).

**Convergent mode — `Literature Review.xlsx`.** Three sheets, one per sub-question (pharmacy
stocking of buprenorphine, dispensing of buprenorphine, dispensing of methadone), columns:
`Authors · Title · Year · Full Citation · Focus · Location · Method · Findings · Notes · Link`
(+ `Hypothesis`). Reading to characterize a question already chosen. Row 2 of the first sheet is
a self-documenting template row — instructions written as example content.

**The sheet structure is the decomposition of the question.** One tab per sub-question is how she
holds a compound question apart.

## The nine steps

| | Step | How she actually did it | Tool today |
|---|---|---|---|
| 1 | Start from nothing | "Free rein — any topic, any drug." | — |
| 2 | Narrow the kind of project | Talked to 4 professionals; chose a drug study, partly for industry exposure | — (career constraint, human input) |
| 3 | Pick the topic | Biosimilars vs originators — from an industry professional | — |
| 4 | **Pick the outcome** | Found a well-published author in her setting, read what outcomes *she* uses → adherence and persistence | **no** |
| 5 | **Pick candidate drugs** | Her specialty pharmacy's formulary list, filtered two ways: understudied **but** long enough on market to have data. Asked Claude to shortlist | **no** |
| 6 | Pick the originator/biosimilar pair | — | partial (synonym expansion) |
| 7 | **Pick the indication** | Chose Crohn's because it was *most likely to have HCRU data* — data availability, not clinical interest | **no** |
| 8 | **Verify the gap** | Searched; found it unstudied exclusively in Crohn's and unstudied in the US market | **yes — this is the product** |
| 9 | Add a second angle | Product hopping, also unestablished | partial |

## What this changes

**1. The bottleneck is upstream of us.** The tool answers *"is this a gap?"* Her laborious weeks
were spent on *"what should I even look at?"* A gap verifier is useful; a gap finder is what the
narration describes needing.

**2. Steps 4, 5 and 7 are mechanizable, and they share a shape** — each is a *ranked shortlist
under constraints*:

- **Outcome selection** = which outcomes do productive authors in this setting actually publish?
  Derivable from the literature itself.
- **Drug selection** = from a supplied list (a formulary), which molecules are understudied *and*
  mature enough to have data? This is a two-sided filter and it is exactly what an evidence map
  computes — thin matrix, sufficient years on market. **A map across many drugs answers step 5.**
- **Indication selection** = which indication is most likely to have the data type I need? A
  coverage question over the same map.

**3. She independently tracks Location and Method** as first-class columns in the mature review.
That is our geography facet (ADR-008) and our design column, arrived at separately. Good
validation. She does not track population as a column — worth asking whether that reflects her
domain or an omission.

**4. Gaps are published, in prose, in places we already retrieve.** Her infliximab row quotes a
scoping review's future-research paragraph: *"we recommend future research to differentiate
outcomes by disease state… we highlight the value of claims databases."* That sentence is
approximately her final research question, handed over by another paper. Systematic reviews and
scoping reviews routinely end with an explicit research agenda, and **we currently classify those
papers into a cell and throw the paragraph away.** Mining "future research" and "limitations"
sections is a cheap, high-signal source of candidate gaps — and unlike a derived gap, it comes
pre-attributed to a citable author.

**5. The unit of analysis may be wrong.** Today: one drug, all indications. Step 5 needs one
outcome across *many drugs*. Same matrix function, transposed inputs. Worth knowing before the
data model hardens.

## Scope decision (ADR-016)

**Long-term the product replicates the workflow; steps 4–9 are what would be sellable. Build
order is step 8 first, validated, then expand** — every upstream step consumes step 8's output,
so an unvalidated verifier under a finder multiplies errors instead of isolating them.

Carried into the first build, cheap halves only: research-agenda mining (EGM-31) and a plural
subject in the data model (EGM-32). Cross-drug maps, outcome selection and indication ranking
are deferred.

**Known gap in the plan:** steps 4–7 output rankings and shortlists. Gap precision does not
measure those, and the gold set being built does not cover them. A second evaluation method is
needed before any of it ships — see below.

## Perishable asset: her decision trace

Her SPAL funnel is one fully worked example of steps 2–8 done correctly, and she still remembers
*why* she made each call — why adherence and persistence, why that formulary shortlist, why
Crohn's rather than another indication. That reasoning is not in either spreadsheet and will fade.

Capturing it now, as a short structured interview, gives the eventual funnel evaluation its first
labeled case. Cheap to collect, impossible to reconstruct later.

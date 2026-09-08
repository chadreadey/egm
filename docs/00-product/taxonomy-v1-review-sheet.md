# Taxonomy v1 — Review Sheet for Rosalie

**Machine-readable counterpart:** `taxonomy/taxonomy_v1.json`. That file is what the software loads; this sheet is the same content in prose. Red-line here, and the JSON gets updated to match — they must never drift.

**What this is:** the definition of every row and column in the grid. These sentences are fed
verbatim to the model that sorts studies into cells — so this document *is* the tool's behavior.
Changing a sentence here changes what the tool does, with no code change.

**Status: APPROVED by the design partner.** This is now the human-readable record of what was
ratified, not a draft awaiting review. The four questions at the foot were accepted as drafted —
they are decisions now, kept visible because they were flagged uncertain when written and a
future reader should know they were accepted rather than resolved by analysis.

**To change anything here later:** edit this sheet, update `taxonomy/taxonomy_v1.json` to match,
and add a decision-log entry. A definition edit changes the classifier's behavior with no code
change, so it is a product change, not a documentation change.

**Where to focus:** the **boundary rules** under each definition matter more than the
definitions themselves. A study rarely fails to match any row — it matches two, and the boundary
rule decides. The safety/immunogenicity boundary and the cohort/claims boundary are the two I'd
most expect to have gotten wrong.

Structure: 8 outcome rows x 6 study-design columns. One design per study; a study may carry
multiple outcomes.

**One structural note:** rows are not universal. Immunogenicity is meaningless for a small
molecule, and switch-back describes substitution, which not every drug has. Rows that do not
apply to the drug being mapped are **hidden from the grid entirely, never shown as empty** —
an inapplicable row drawn as empty cells would be a whole row of gaps that aren't gaps. This
sheet defines the *biologics* version; other drug classes would need their own pass, with you.

---

## Outcome domains (rows)

### EFF · Clinical effectiveness
Did the drug work? Disease-activity, response, remission, relapse, or clinical-endpoint results,
whether from a trial or real-world use.
*Examples:* clinical remission rates after switching; endoscopic response; steroid-free remission.
**Boundary:** if the endpoint is reported by the patient rather than measured by a clinician, it
belongs in PRO, not here. Report both when the study measures both.

### PER · Persistence and adherence
How long patients stay on therapy and how consistently they take it. Persistence (time to
discontinuation), adherence/compliance (medication possession ratio, proportion of days covered),
and treatment duration.
*Examples:* 12-month persistence after a non-medical switch; proportion of days covered.
**Boundary:** stopping the drug entirely is PER. Stopping *and returning to the originator* is
SWB. If the study reports discontinuation without saying what happened next, it is PER only.

### SWB · Switch-back and discontinuation after switching
Patients switched to a biosimilar who then revert to the originator product, or discontinue
specifically in the context of a switch. The switching event is what distinguishes this row.
*Examples:* reversion rate after mandated non-medical switch; predictors of switch-back; nocebo-
attributed discontinuation after switching.
**Boundary:** requires a switch. Discontinuation in a treatment-naive or non-switching population
is PER. If a study reports both overall persistence and switch-back specifically, tag both.

### SAF · Safety (excluding immunogenicity)
Adverse events, serious adverse events, infections, malignancy, injection-site and infusion
reactions, mortality, and other harms — **except** anything antibody-mediated.
*Examples:* serious infection rates after switching; injection-site reaction frequency.
**Boundary:** *(the one I most expect to be wrong)* immunogenicity endpoints go to IMM, never
here, even when the paper presents them inside a safety section. If a study reports adverse
events **and** anti-drug antibodies, tag both SAF and IMM. Are infusion reactions safety, or are
they immunogenicity when antibody-mediated? **Your call — I have put them in SAF; correct me.**

### IMM · Immunogenicity
Anti-drug antibody formation, neutralizing antibodies, antibody titers, and their consequences
for drug levels or response. Trough concentrations and therapeutic drug monitoring where framed
as an immunogenicity question.
*Examples:* ADA incidence after switching; neutralizing antibody rates; drug levels pre/post
switch.
**Boundary:** split out of safety because it is the biosimilar-specific concern and hides inside
a general safety row (ADR-007). Pharmacokinetics *without* an antibody or drug-level framing is
not IMM — flag it for me if that case comes up; v1 has no PK row and that may be a mistake.

### HCRU · Healthcare resource utilization
Counts of healthcare use: hospitalizations, emergency visits, outpatient and infusion-center
visits, imaging, procedures, surgery.
*Examples:* IBD-related hospitalizations post-switch; infusion-center utilization.
**Boundary:** *counts* of use are HCRU; those counts *priced in currency* are COST. A study
reporting both tags both.

### COST · Costs
Money: drug acquisition cost, total cost of care, out-of-pocket spend, cost offsets, budget
impact.
*Examples:* per-member-per-month impact of biosimilar adoption; annual total cost of care.
**Boundary:** an economic *model* producing a cost estimate is COST for the row and ECON for the
column. An observed claims-based cost analysis is COST + CLM. **Both are cost evidence; only one
is claims evidence** — this is exactly the distinction that makes a payer gap visible (ADR-010).

### PRO · Patient-reported outcomes and quality of life
Anything reported by the patient: validated instruments (IBDQ, SF-36, EQ-5D, work-productivity
measures), symptom scores, treatment satisfaction, patient preference.
*Examples:* quality of life before and after switching; treatment-satisfaction scores.
**Boundary:** the reporter decides, not the topic. Clinician-assessed disease activity is EFF
even when it concerns symptoms. Secondary or exploratory patient-reported endpoints still count —
missing these when they are secondary is a known failure mode (FM-4).

---

## Study designs (columns) — exactly one per study

Two tags appear below and they change what the grid claims:

- **`primary evidence`** — an empty cell in this column counts as a real gap.
- **`non-suppressing`** — evidence can sit here, but it never cancels a gap elsewhere in that
  row. This is your A5 and A4 calls made mechanical: a systematic review or an economic model
  does not make the primary evidence exist.

### RCT · Randomized controlled trial — `primary evidence`
Prospective, randomized allocation. Includes randomized switch and open-label extensions of
randomized trials.
**Boundary:** non-randomized prospective interventional studies are COH.

### COH · Cohort / electronic health record / registry — `primary evidence`
Observational follow-up of a defined group over time, drawn from clinical records, a registry, or
prospective observational enrollment. Includes single-arm real-world switch cohorts.
**Boundary vs CLM** *(the second one I expect to be wrong)*: the **data source** decides, not the
design. Clinical detail — lab values, endoscopy, disease activity scores — means COH. Billing and
dispensing records without clinical detail mean CLM. A registry with clinical variables is COH
even when it is very large. Where a study links claims to clinical data, I have defaulted to CLM;
**tell me if that is backwards.**

### CLM · Claims / administrative database — `primary evidence` · *payer-relevant*
Analyses of administrative claims or dispensing data: commercial or Medicare/Medicaid claims,
pharmacy benefit data, IQVIA/MarketScan/Optum-type sources.
**Special status:** an outcome row with an empty claims cell is flagged a **payer gap**, however
much trial evidence sits beside it (ADR-010).

### XS · Cross-sectional / survey — `primary evidence`
A single point in time, no longitudinal follow-up: surveys of patients, prescribers or payers;
point-prevalence analyses; discrete-choice experiments.
**Boundary:** qualitative interview and focus-group studies are **out of scope for v1** (your A3
call) — they land nowhere and will be dropped at screening. If you find yourself wanting them
during labeling, say so and it becomes taxonomy v2.

### SLR · Systematic review / meta-analysis — *non-suppressing*
Systematic reviews, meta-analyses, and pooled analyses of published studies.
**Special status:** never suppresses a gap flag elsewhere in its row (ADR-007, your A5 call). A
review does not make the primary evidence exist.

### ECON · Economic model — *non-suppressing*
Cost-effectiveness, cost-utility, budget-impact, and simulation models producing estimates rather
than observations.
**Special status:** like SLR, never suppresses a gap flag (ADR-010, your A4 call). A model is not
an observation.

---

## Recorded on every study (not a row or column)

Per ADR-008/ADR-009, so the grid can show "studied — but only in adults" or "studied — but only
outside the US":

- **`population`** — adult · pediatric · mixed · unclear
- **`geography`** — US · non-US · multinational · unclear
These three are why a cell can come back **partially covered** — a third state between "studied"
and "gap." A cell holding four adult US studies and nothing pediatric is not a gap, but it is not
a clean answer either, and the grid says so rather than rounding it up to "studied."

- **`indication`** — which indication the study was in. A map covers *all* of a drug's
  indications, so a cell showing "4 of 11 indications" is telling you something real: evidence
  exists, but not for the indication you care about. The list of a drug's indications comes from
  FDA labeling, not from the model.

**Rule the classifier is given explicitly:** these describe the *study population*, never the
authors' institution. A paper from a US university analyzing a Danish registry is **non-US**
evidence. `unclear` is always preferred over a guess.

---

## Questions embedded above, collected

1. Infusion and injection reactions — SAF, or IMM when antibody-mediated?
2. Pharmacokinetics without an antibody framing — does v1 need a home for it?
3. Cohort vs claims when a study links claims to clinical data — which wins?
4. Anything in your ustekinumab work that resisted classification here? Those cases are the
   most valuable thing in this document — they are where the taxonomy is actually wrong.

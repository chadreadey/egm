# How to Build a Gold Case — Walkthrough

For any pharmacist or researcher labeling a case. You need no background on the software. Budget
about **3–4 hours**, splittable across sittings. Everything happens in
`goldcase-template.xlsx`.

---

## What you're doing, and why it matters

We built a tool that takes a drug, searches the published literature, and sorts what it finds
into a grid: **outcome type** down the side, **study design** across the top. The cells that come
back empty are the point — those are the research gaps.

The danger is obvious. If the tool's search is bad, it marks a cell empty that isn't, someone
puts that in a poster, and a reviewer who knows the missed paper sinks them. So the tool is
useless until someone who knows the literature checks its work.

**That's this job.** You write down what you know is true. We run the tool on the same drug and
compare. The difference is the tool's error rate, published openly alongside it. You're not
proofreading software — you're producing the measurement that makes it trustworthy at all.

**Please don't inflate your certainty to be helpful.** An honest "I don't know" is more useful
here than a confident guess, and the sheet is built to reward it. Guesses corrupt the exact
number this all rests on.

---

## Before you start

Pick a drug you already know well. This should be mostly transcription of what's in your head
plus searches you've likely already run — not a fresh systematic review. If you find yourself
doing genuinely new research, the case is too far from your expertise; say so and we'll pick
another.

Open the workbook and skim two tabs: **Example** (a filled-in version with the reasoning spelled
out for each row) and **Codes** (all 14 categories with definitions). Keep Codes open as you work.

---

## Step 1 · Case info · 2 minutes

Fill in the drug, your name, the date. Leave `taxonomy_version` as `v1`.

`indication_scope` is normally `all` — a map covers every indication of the drug, not just the
one you care about, because switching literature crosses indications.

## Step 2 · The cell pass · 30–45 minutes · **the important one**

Go to **True gaps**. All 32 cells are already listed — every outcome crossed with the four study
designs that count as primary evidence. Your job is one dropdown per row:

- **`confident_empty`** — you'd be willing to write "no published studies have examined this" in
  a manuscript with your name on it.
- **`unknown`** — anything less than that.

That's the whole test. If you'd hedge in front of a preceptor, it's `unknown`.

**Use `unknown` freely.** Unknown cells are removed from scoring entirely — not counted as gaps,
not counted as evidence. Nobody is graded on how many cells you were sure about. A short list of
cells you genuinely stand behind is worth far more than a complete grid of maybes, and the
tool's published error rate depends on that being true.

You'll notice systematic reviews and economic models aren't listed. Deliberate: a review doesn't
make the underlying primary evidence exist, and a model isn't an observation. Neither can fill a
gap, so neither is scoreable.

**This step is short and it carries the headline number.** If your time collapses after this,
send it anyway — it's still valuable on its own.

## Step 3 · The study list · 2–3 hours

Go to **Studies**. List the studies that belong on this map. **Target ~30.** Thirty chosen well
beats sixty dumped in.

If the drug has many indications, spread across them — two or three per indication rather than
thirty on your specialty. Breadth is what stress-tests the search.

Per row:

| Column | What to put |
|---|---|
| **ref** | However you'd normally cite it. Rough is fine. |
| **pmid / doi / nct_id** | **At least one is required.** This is how the tool's results get matched to yours; a citation with no identifier can't be scored and effectively disappears. |
| **design** | One only. Dropdown. When torn between cohort and claims: *what was the data source?* Clinical detail (labs, endoscopy, disease scores) = cohort. Billing and dispensing only = claims. |
| **outcomes** | One or more, comma-separated (`PER,SWB`). Tag everything the study actually reported, including secondary endpoints. |
| **population** | adult / pediatric / mixed / unclear |
| **geography** | Where the **patients** were, never where the authors work. A US university studying a Danish registry is `non-US`. |
| **indication** | Which indication the study was in. |
| **must_find** | `yes` if a preceptor would fault the tool for missing it. `no` for genuinely obscure things — those score as bonus credit and never as a penalty, so `no` costs you nothing. |
| **notes** | Anything odd. See below. |

### The three studies that matter most

Before you finish, make sure you've included:

- **At least 3 studies findable only under a brand or biosimilar-suffix name** (`synonym_only = yes`).
  Drug naming is the single biggest way this kind of search fails — a query for the plain generic
  silently misses them.
- **At least 2 conference abstracts** (`source_tier = grey`). Never indexed in PubMed, and often
  where switching data appears first.

**Twenty studies including these beats forty without them.** If you're cutting for time, cut
ordinary studies and keep these.

## Step 4 · Notes · as you go

The `notes` columns are, honestly, the most valuable thing you'll produce.

Write down anything that resisted the categories: a study that could sit in two outcome rows, a
design that didn't fit the six options, a category whose definition felt wrong for how the
literature actually reads. Those notes are how the categories get fixed. A labeled row tells us
the tool got one study wrong; a note tells us the framework is wrong, which is worth much more.

## Step 5 · Send it back

Send the workbook. It gets converted to a machine-readable format and **you review that
conversion once** — a silent conversion error would corrupt everything downstream, so it's worth
the ten minutes.

---

## Common mistakes

| Mistake | Why it matters |
|---|---|
| Marking a cell `confident_empty` because you'd *guess* it's empty | This is the metric. A wrong `confident_empty` isn't a small error — it's the whole error. |
| Marking `unknown` apologetically | It's the correct answer whenever you're unsure. Nothing is lost. |
| Only one outcome per study | Most studies report several. Under-tagging makes the tool look wrong when it was right. |
| Geography from author affiliation | It's the study population. This one is genuinely easy to get wrong. |
| Skipping the identifier | The row becomes unscoreable. |
| Thirty studies all in your own indication | Kills the breadth test. |
| Leaving `must_find` blank because it feels like a judgment call | It is one — that's why we want yours. |

## What happens to your work

It becomes the answer key. Every future version of the tool gets scored against it, and the score
gets published with the tool rather than kept quiet. When the tool misses something you listed,
we look at *where* it was lost — the search, the screening, or the sorting — and fix that layer.
You'll see that miss report; it's more interesting than the score.

The bar the tool has to clear before it ships: **when it marks a cell as a gap, it must be
genuinely empty at least 95% of the time.** Your labels are what decides whether it gets there.

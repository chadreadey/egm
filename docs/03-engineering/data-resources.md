# Analytic Data Resources

The tool maps **published literature** — PubMed, ClinicalTrials.gov, conference abstracts. It
never touches patient-level data, and no licensed database contributes anything to a map.

This matters in exactly one place: the synthesis step proposes research designs, and a design is
only useful if the reader can run it. So a run carries a free-text `analyst_note` describing what
data the person has; the prompt respects it. That is the whole mechanism.

- **Default and assumption: free, public data only** — MEPS, NHANES, CMS public use files, FDA
  FAERS, published registry data, surveys and discrete-choice experiments, chart review at a
  practice site, structured literature synthesis.
- Proprietary claims and EHR databases (MarketScan, Optum, IQVIA, institutional warehouses) are
  **out of scope**. Licensed access is asymmetric between collaborators, sits under data use
  agreements written for specific research, and is patient-level — which the product's non-goal
  in `00-product/vision.md` rules out entirely. Keeping the tool clear of it is what keeps the
  security surface small and HIPAA out of the picture.
- A narrative must name a specific dataset and population; "use claims data" is not actionable.
- A gap is **addressable**, never **filled**, by the existence of any dataset. The matrix maps
  published evidence; closing a gap is separate work in a separate system.

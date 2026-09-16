# R&D Financing Chain: Verification Findings

**Date:** September 14, 2026
**Method:** Three adversarial research agents, each assigned one cluster of the 27 claims in `rd-chain-verification-brief.md`, instructed to falsify with primary sources (NIH, FDA, CMS, ISPOR, AMCP, Cochrane, Campbell/3ie, peer-reviewed cost and origination studies, issuer filings). Their full reports, with verdict tables and source lists, are in `verification/`. This file is the merged result and the basis for version 2 of the map.

## Scorecard

| Verdict | Count | Claims |
|---|---|---|
| Supported | 3 | A2 cross-sectional studies; B2 reviewers assess as reported; B6 self-funded and venture-funded both count as private |
| Partly supported | 16 | A1, A4, A6, A7, E2, B1, B3, B4, B7, B9, B10, D2, C1, C2, C4, C5 |
| Refuted | 6 | A3 guidelines need ~10-study meta-analyses; A5 existing meta-analysis is a no-go; E1 literature review only at S2, S7, S8; B5 seed investors are pitched a QALY case; D1 diligence actor list is complete; C3 QALY and DALY definitions |
| Could not verify | 2 | B8 phase-level financing shares (filled from BIO, issuer filings, federal programs); C6 the phase-by-phase HEOR trigger list (no source attaches those triggers to phases) |

Of the six refutations, three were Rosalie's statements (A3, A5, C3), two were Chad's working model (E1, D1), and one was a mix (B5). Rosalie's process descriptions held up better than her statements about industry, which she flagged herself.

## The corrections that redraw the map

**1. Literature review is continuous from preclinical through approval, not confined to the front and back of the chain.** Version 1 put literature review at S2, S7, and S8 only. Literature synthesis is mandated or standard at every stage between: IND applications require pharmacology, toxicology, and prior-human-experience summaries (21 CFR 312.23); every Development Safety Update Report has a literature section (ICH E2F); systematic reviews of animal studies (SYRCLE, CAMARADES) inform the go-to-clinic decision; Phase 3 design must start from a systematic review that defines the comparator and endpoint network, because NICE, IQWiG, and the EU Joint Clinical Assessment require an SLR-based network meta-analysis; post-market pharmacovigilance monitors literature weekly (EMA GVP VI). The framing shifts by stage: "what is known about the target" at S3, "what supports safety" at S4 and S5, "what will the comparator network look like for HTA" at S6. Redraw: teal marks at every stage S2 through S8.

**2. Formal HEOR engages at Phase 2, not preclinically, and there is no HEOR in a grant.** Version 1 had a first formal analysis at S3 and a one-line impact statement at S2. NIH scores Significance as scientific importance ("an important gap in knowledge") with no economic criterion; only SBIR/STTR Phase II requires a commercialization plan. Preclinical "early HTA" (headroom analysis, early cost-effectiveness) is methodologically mature but rare: one review found seven US examples, mostly funder-sponsored and academic. Six of eleven top-25 pharma companies build payer and HTA perspectives into the target product profile during Phase 2, early HTA scientific advice mostly happens during Phase 2 trials, and FDA asks that patient-reported outcome instruments be developed before confirmatory trials. Redraw: hollow HEOR marks at S1, S3, S4; the filled "formal engagement" mark moves to S5; the S2 mark is removed.

**3. Seed investors are not pitched a QALY case.** Rosalie's account of a small company presenting cost-of-disease and QALY or DALY potential to a seed investor is refuted. Venture investors rank team above product and market; biotech diligence is mechanism, IP, team, regulatory path, unmet need, competition, and market size. Seed and Series A money funds preclinical and IND-enabling work; Phase 1 is Series A and B. Cost-of-illness and QALY models before Phase 2 are built for pharma partners and payers, not seed investors.

**4. Private equity buys services and commercial-stage assets, not Phase 3 pipelines.** Buyout PE deliberately avoids scientific and pipeline risk, buying CROs, CDMOs, commercialization services, generics, and commercial-stage products. Phase 3 assets are financed by pharma M&A (average Phase 3 asset deal about $3.9B), public follow-on offerings (the largest US source), synthetic royalties, and a few dedicated life-science co-development vehicles (Blackstone, Bain Capital, Carlyle/Abingworth), whose diligence is trial design, probability of approval, and revenue forecast. "Insurer acceptance" is never observed before launch; it is forecast through payer advisory boards, pre-approval information exchange, and ICER drafts (median four months before approval). The Theranostics "too early" conclusion is consistent with how buyout PE behaves, not an anomaly.

**5. Coverage is largely statutory; the real payer question is tier, utilization management, and net price.** Medicaid must cover nearly all FDA-approved drugs from the roughly 780 manufacturers with rebate agreements. Part D plans must carry two drugs per class, all or substantially all drugs in six protected classes, and decide on new drugs within 180 days. What determines revenue is preferred status and tier, prior authorization and step therapy, PBM exclusion lists (600-plus products on each big-three list), net price after rebates, IRA negotiation timing (year 9 for small molecules, year 13 for biologics), and, for select Part B drugs, a national coverage determination.

**6. An existing meta-analysis is a signal to appraise and update, not a stop sign.** Half of systematic reviews are out of date within 5.5 years and a quarter within two; two-thirds of meta-analyses have overlapping duplicates; existing lung-cancer reviews missed 40 percent or more of treatments and trials. The norm is check currency, appraise (AMSTAR 2), then update or extend. HTA bodies require the sponsor's own SLR regardless of what is published. This matters directly for EGM: an existing review should lower a gap's priority, not erase it.

**7. Guidelines grade a body of evidence, not meta-analyses, and "ten studies" is a funnel-plot rule.** GRADE starts randomized trials at high certainty and a single well-run trial can suffice; only 8.5 percent of ACC/AHA recommendations rest on Level A evidence. The ten-study figure is Cochrane's minimum for testing funnel-plot asymmetry inside a meta-analysis. Scoping reviews sit on no hierarchy at all, and a meta-analysis is a statistical step some systematic reviews contain, not a level above them.

**8. QALY and DALY were misdescribed.** A QALY is a year of life weighted by health utility, with one year in full health equal to one. A DALY is years of life lost plus years lived with disability, so one DALY is one lost year of healthy life and includes non-fatal disability. ICER uses cost per QALY and the equal-value life year gained at $100,000 to $150,000 thresholds. DALYs are WHO and IHME burden metrics and do not appear in ICER's framework or the AMCP Format; they are not a US payer or investor metric.

## What the map is missing

**Financing sources.** SBIR/STTR (S2 to S4); disease-foundation venture philanthropy such as the Cystic Fibrosis Foundation's investment in Vertex (S2 to S6); BARDA and Project BioShield, which supported 116 approvals (S3 to S6); pharma options and alliances, more than half of which are struck preclinically (S3 to S5); Series B and C and crossover rounds (S4 to S5); IPOs and follow-ons (S5 to S6); synthetic royalties and co-development funds (S6, S8); partner milestones, NCI cooperative-group trials, and investigator-initiated trials for new indications (S8). Children's Oncology Group data supported 47 percent of pediatric oncology indications.

**Diligence and evidence gates.** Tech-transfer offices and the USPTO (S2 to S3); SBIR study sections and foundation scientific review (S2 to S4); FDA pre-IND and the 30-day IND review, IRBs (S4); data monitoring committees and the end-of-Phase-2 meeting (S5); FDA advisory committees (S6); pharma business development at every stage from S3 to S8; public and sell-side investors (S5 to S8); payer advisory boards and ICER (S6 to S7); P&T committees, Medicaid preferred drug lists, PBMs (S7 to S8); EU JCA, NICE, G-BA (S7); CMS national coverage determinations for select Part B drugs (S7); IRA selection (S8).

**Evidence activities.** Animal-study systematic reviews and target-reproducibility checks at S3 (Bayer and Amgen reproduced only 11 to 25 percent of published target claims); DSUR literature sections and reference safety information at S4 and S5; PRO instrument development at S4 and S5; SLR-fed network meta-analysis and external-control sourcing at S6; pharmacovigilance literature monitoring at S8. Epidemiology is continuous rather than confined to S1 and S3, and its heaviest workload is post-market (Sentinel, claims-based safety studies, post-authorization safety studies).

## Stage by stage: which evidence work is it, and who consumes it

| Stage | Evidence work | Consumed by |
|---|---|---|
| S1 Unmet need | Epidemiology (prevalence, burden, GBD); academic burden-of-illness and cost-of-illness literature. No asset-specific HEOR. | Funders setting priorities, foundations, pharma commercial teams |
| S2 Discovery | Literature review and gap mapping producing a question (PICO for intervention questions; other frames for prevalence, prognosis, diagnosis). Grant significance statement is scientific, not economic. | NIH study sections (importance, rigor and feasibility, expertise), foundation reviewers, tech transfer |
| S3 Preclinical | Literature review of the target (animal-study SRs, reproducibility), IND summaries, natural-history epidemiology, patient-flow forecasting. Gap work here is "is the published target evidence real and complete." Early HTA exists but is rare. | Venture investors (team, mechanism, IP, regulatory path, market), pharma BD, SBIR reviewers, USPTO, FDA pre-IND |
| S4 Phase 1 | DSUR safety literature, literature-derived dose and endpoint assumptions, PRO concept elicitation, early economic model seeded from the TPP (draft). | FDA IND review, IRBs, Series A and B investors, pharma BD |
| S5 Phase 2 | Formal HEOR begins: payer and HTA perspectives in the TPP, early HTA scientific advice, PRO validation, economic endpoint selection, integrated evidence plan. Comparator selection from literature (ICH E10). | FDA end-of-Phase-2, DMCs, crossover and public investors, pharma BD, early payer research |
| S6 Phase 3 | SLR defining the comparator-by-outcome network for NMA; trial-embedded utilities and resource use; global value dossier; CEA and budget-impact model build. Gap work here is the evidence network across all drugs in the indication. | FDA advisory committees, pharma M&A, royalty and co-development funds (probability of approval, forecast), ICER drafts, payer advisory boards |
| S7 Market access | AMCP Format dossier: disease-based CEA, budget impact, interactive model, SLR chapters; ICER review; ex-US HTA submissions. Epidemiology for REMS and registry design. | P&T committees, PBMs, Medicaid PDLs, ICER, EU JCA, NICE, G-BA, CMS |
| S8 Post-market | Real-world evidence (effectiveness, adherence, total cost), pharmacovigilance literature monitoring, pharmacoepidemiology (heaviest here), new-indication literature review and gap map, unapproved-use dossiers. | FDA sNDA review, pharma BD, P&T re-review, investors, IRA selection |

## What this means for EGM

- **Home stages hold: S2 and S8.** S2 is the closest analogue to the Campbell/3ie evidence-gap-map use case (research prioritization for grant applicants and funders). S8, medical affairs and lifecycle teams looking for new indications and investigators looking for unanswered questions, is the largest audience.
- **Two extensions are real, with conditions.** S3 works for biotech founders and venture diligence if the matrix includes animal-study designs and reproducibility signals. S6 and S7 work for HEOR and HTA-strategy teams if the matrix is comparator by outcome by design across all drugs in the indication (the network-meta-analysis network), not the sponsor's drug alone.
- **The least-served users are S4 and S5 clinical teams**, who need currency and completeness of a maintained evidence library and safety surveillance, not gap discovery.
- **Four product changes follow from the formal EGM method.** Label cells as absolute gap (no primary studies), synthesis gap (studies but no review), or evidence present. Show study count and design in the cell rather than treating empty as important. Pair the map with a stakeholder priority pass, because an empty cell is a candidate, not a priority. Treat an existing meta-analysis as "appraise and update," not as a closed cell.
- **Vocabulary risk.** Pharma's own phrase "evidence gap" means a stakeholder-need gap in an integrated evidence generation plan, not an empty literature cell. Positioning copy for industry buyers should say which one is meant.
- **The monitoring idea is a separate product today but the market is consolidating.** Norstella now owns Citeline, Evaluate, and MMIT (coverage alerts); Cortellis and Dimensions link literature to trials, patents, and policy. None offers PICO-level synthesis plus monitoring in one product. A gap-map product that ignores trial registries and policy data will look like a subset of those.
- **HEOR is still not EGM.** But the SLR chapters of AMCP and HTA dossiers are a concrete downstream consumer of a clean evidence matrix.

## What is still unknown

- The phase-by-phase HEOR triggers Rosalie described (administration burden at Phase 1, adherence and delivery cost at Phase 2, utilization at Phase 3) could not be attached to any source; documented deliverables differ and are listed in the HEOR report.
- No single source publishes which financing instrument dominates at each phase; the redrawn money track is assembled from BIO, issuer filings, and federal program pages.
- Whether S3 target selection is done from literature at all, or purely from epidemiology and clinical intuition, remains an interview question (a small-biotech contact).
- The actual PE and co-development diligence checklist (Vistria healthcare team) was not verifiable from public sources beyond Bain's characterization.
- NICE's methods manual returned an access error, so its SLR requirement is confirmed only through secondary sources. ISPOR's sector split is published only for early-career members.

## Sources

Each report in `verification/` carries its own numbered source list with vendor and commercially interested sources marked. Report 1 covers evidence methods and tool positioning (claims A1 to A7, E1, E2). Report 2 covers financing and diligence (B1 to B10, D1, D2). Report 3 covers HEOR timing (C1 to C6).

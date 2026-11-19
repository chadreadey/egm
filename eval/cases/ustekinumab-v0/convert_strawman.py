"""Convert the standalone ustekinumab strawman gold case into the repo's GoldCase schema.

Source: gold_case_ustekinumab.json from the standalone build (build_gold_case.py, kept in the
project files outside the repo). Run from this directory:

    python3 convert_strawman.py /path/to/gold_case_ustekinumab.json [/path/to/runs]

Writes:
  gold.json      GoldCase (docs/02-evaluation/gold-set-schema.md), what `egm-eval` reads
  records.json   classification input for `egm-eval classify-gold` (oracle retrieval: every gold
                 study, title and identifiers; abstracts are fetched from PubMed at run time)
  excluded.json  the two planted exclusions (a letter, a duplicate poster), kept for reference
  runs/*.mapRun.json  the standalone SIMULATED runs re-expressed as MapRun, if a runs dir is given

HAND EDITS AFTER CONVERSION (2026-11-18) that this script does NOT reproduce, so rerunning it
would silently undo them: gold.json drops SWB from the Feldman SB17 and Blauvelt ABP 654 rows
(their abstracts report no discontinuation or reversion after the switch), and records.json
carries the three ECCO 2026 poster abstracts pasted from Crossref. Treat gold.json and
records.json as the source of truth now; keep this script for the audit trail only.

Reconciliation with the repo taxonomy (taxonomy/taxonomy_v1.json): the strawman's 14 codes were
reconstructed from the labeling guide. They match the repo's 8 outcome rows and 6 design columns
exactly except one spelling, SR -> SLR. source_tier peer_reviewed -> indexed.
"""
import json, pathlib, sys

HERE = pathlib.Path(__file__).parent
DESIGN = {"SR": "SLR"}
TIER = {"peer_reviewed": "indexed", "grey": "grey", "trials_registry": "trials_registry"}


def geo(v):
    """The strawman recorded free-text geography; the schema's facet is a closed enum."""
    t = v.lower()
    if t == "us":
        return "US"
    if t.startswith("multinational") or "/" in t or " and " in t:
        return "multinational"
    if t.startswith("unclear") or t == "not shown":
        return "unclear"
    return "non-US"  # a single named non-US country


def yes(v):
    return v is True or str(v).lower() == "yes"


def ids(r):
    out = {}
    for k in ("pmid", "doi", "nct_id"):
        if r.get(k):
            out[k] = r[k]
    return out


def gold_study(s):
    row = dict(ref=s["ref"], **ids(s), year=s["year"], design=DESIGN.get(s["design"], s["design"]),
               outcomes=s["outcomes"], population=s["population"], geography=geo(s["geography"]),
               indication=s["indication"], must_find=yes(s["must_find"]), synonym_only=yes(s["synonym_only"]),
               source_tier=TIER[s["source_tier"]], design_verbatim=s["design_verbatim"], design_fit=s["design_fit"])
    if not ids(s):
        # Conference abstracts carry no PMID/DOI/NCT id; the scorer matches these on exact title.
        row["title"] = s["title"]
        if s.get("abstract_id"):
            row["notes"] = f"abstract {s['abstract_id']}. "
    note = " ".join(x for x in (row.get("notes", ""), s.get("notes") or "", f"Geography as labeled: {s['geography']}.",
                                f"Verified: {s['verification']}") if x)
    row["notes"] = note.strip()
    return row


def main(src, runs_dir=None):
    g = json.loads(pathlib.Path(src).read_text())
    info = g["case_info"]
    gold = dict(
        case_id="ustekinumab-v0",
        drug=info["drug"],
        indication_scope="all",
        taxonomy_version="v1",
        labeled_by=info["labeler"],
        labeled_at=info["date"],
        studies=[gold_study(s) for s in g["studies"]],
        true_gaps=[dict(outcome=c["outcome"], design=c["design"], status=c["status"], notes=c["notes"])
                   for c in g["cells"] if c["status"] in ("confident_empty", "unknown")],
        notes=("STRAWMAN pending pharmacist review. Engineer-labeled 2026-11-18; only two cells are "
               "confident_empty (PRO x CLM, IMM x CLM, both structural). Study identifiers were verified via "
               "search results and publisher pages because PubMed was blocked from the build environment. "
               "Synonyms recorded for the search gold set: " + ", ".join(info["synonyms"]) + "."),
    )
    (HERE / "gold.json").write_text(json.dumps(gold, indent=2) + "\n")

    records = [dict(id=s["sid"], **ids(s), title=s["title"], year=s["year"], source_tier=TIER[s["source_tier"]], abstract="")
               for s in g["studies"]]
    (HERE / "records.json").write_text(json.dumps(records, indent=2) + "\n")
    (HERE / "excluded.json").write_text(json.dumps(g["excluded"], indent=2) + "\n")

    if runs_dir:
        out = HERE / "runs"
        out.mkdir(exist_ok=True)
        for p in sorted(pathlib.Path(runs_dir).glob("*.json")):
            run = json.loads(p.read_text())
            studies = []
            for i, r in enumerate(run["retrieved"]):
                st = dict(id=f"{run['run_id']}-{i}", **{k: v for k, v in r["ids"].items() if k in ("pmid", "doi", "nct_id")},
                          title=r["title"], source=r["source"], source_tier="grey" if r["source"] == "conference_abstracts" else "indexed",
                          needs_review=False, screen=dict(include=bool(r["included"]), reason=r["screen_reason"]))
                if r["included"] and r["design"]:
                    # The standalone runs predicted design and outcomes only (a title-keyword
                    # classifier); facets were not predicted, so they are recorded as unclear.
                    st["classification"] = dict(design=DESIGN.get(r["design"], r["design"]), outcomes=r["outcomes"],
                                                population="unclear", geography="unclear", indication="unclear")
                studies.append(st)
            mr = dict(id=f"simulated-{run['run_id']}", created_at="2026-11-18T00:00:00Z",
                      input=dict(subjects=["ustekinumab"], context=f"SIMULATED retrieval: {run['note']}"),
                      taxonomy_version="v1", pipeline_version="standalone-simulation",
                      model_id="title-keyword-regex (not an LLM)", prompt_hashes={}, queries=[],
                      candidates_count=len(studies), included_count=sum(1 for s in studies if s["screen"]["include"]),
                      studies=studies, gaps=[], research_agenda=[], status="done", timings={})
            (out / f"{run['run_id']}.mapRun.json").write_text(json.dumps(mr, indent=2) + "\n")
    print("wrote gold.json, records.json, excluded.json" + (", runs/*.mapRun.json" if runs_dir else ""))


if __name__ == "__main__":
    main(*sys.argv[1:3])

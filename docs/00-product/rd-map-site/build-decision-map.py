"""Generates the decision-map SVG for rd-map-site/decisions.html.

Build-time only: the page ships the emitted markup, so it needs no script and no CDN.
Geometry is computed here rather than hand-placed, so text can't drift out of its box.
"""

# One column, top to bottom: a run is a sequence, and reading it as one spine beats saving
# height by splitting it across a gutter the eye has to jump. Sized tighter than the
# two-column version so the whole diagram still fits without horizontal scrolling.
PAD_X, PAD_Y = 14, 11
LINE_H = 15
FONT = 12
NODE_W = 360
GAP = 16          # vertical gap between nodes inside a stage
STAGE_GAP = 22    # gap between stage groups
HEAD = 21         # stage label band
COL_X = 26        # single column, left edge of every node
CANVAS_W = NODE_W + COL_X * 2

# kind: model | code | artifact | unbuilt ; gate=True draws the decision marker
STAGES = [
    ("1", "1 · Retrieve", [
        ("code", False, ["Build queries", "drug synonyms AND taxonomy outcome labels"]),
        ("code", False, ["Fetch PubMed + ClinicalTrials.gov", "capped at 20 records per query"]),
    ]),
    ("1", "2 · Screen", [
        ("model", False, ["Read 5 closed enums per record", "record_type · human_subjects · drug_role",
                          "evidence_type · results"]),
        ("artifact", False, ["Screening sheet, first match wins", "S-01 … S-05, escape S-99"]),
        ("code", True, ["Include, exclude, or park for review"]),
    ]),
    ("1", "3 · Classify", [
        ("model", False, ["Choose design column, outcome rows,", "population, geography, indication,",
                          "confidence 0–1"]),
        ("artifact", False, ["Taxonomy definitions and applies_to"]),
        ("code", True, ["Park below confidence 0.6", "or row inapplicable"]),
    ]),
    ("1", "4 · Matrix", [
        ("code", False, ["Count cells, score coverage,", "set evidence / partial / gap,", "flag payer gaps"]),
        ("code", False, ["Rank candidates: payer, then partial,", "then empty. Assign gap_type"]),
    ]),
    ("1", "5 · Synthesize", [
        ("code", True, ["Gate: more than 10% of the corpus", "unscreened? Say nothing"]),
        ("model", False, ["Write the gap question, why it matters,", "and a study design that would fill it"]),
        ("unbuilt", False, ["Validator: reject absolute absence,", "a named study, a barred dataset"]),
        ("unbuilt", False, ["Claim sentence computed from counts"]),
    ]),
    ("1", "6 · Research agenda", [
        ("model", False, ["Pick the future-research quote", "and its section"]),
        ("code", False, ["Verbatim check against source text"]),
    ]),
]

def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

def layout():
    """Returns (nodes, groups, height). Stages stack top-down in a single column."""
    nodes, groups = [], []
    y = {"1": 26}
    for col, title, items in STAGES:
        top = y[col]
        gy = top + HEAD
        placed = []
        for kind, gate, lines in items:
            h = PAD_Y * 2 + LINE_H * len(lines)
            placed.append({"x": COL_X, "y": gy, "w": NODE_W, "h": h,
                           "kind": kind, "gate": gate, "lines": lines, "col": col})
            gy += h + GAP
        gy -= GAP
        groups.append({"x": COL_X - 12, "y": top, "w": NODE_W + 24,
                       "h": (gy - top) + PAD_Y, "title": title, "label_y": top + 13})
        nodes.extend(placed)
        y[col] = gy + PAD_Y + STAGE_GAP
    return nodes, groups, max(y.values()) + 6

def render():
    nodes, groups, height = layout()
    out = [
        f'<svg class="decision-map" viewBox="0 0 {CANVAS_W} {int(height)}" role="img" '
        f'aria-labelledby="dm-title dm-desc" xmlns="http://www.w3.org/2000/svg">',
        '<title id="dm-title">Decision boundary of an Evidence Gap Mapper run</title>',
        '<desc id="dm-desc">Six stages, read top to bottom. Retrieval and the matrix are deterministic code. '
        'Screening and classification read records with a model and decide with a versioned '
        'sheet and taxonomy. Synthesis is gated by how much of the corpus was screened. '
        'Dashed nodes are designed but not built.</desc>',
        '<defs>',
        '<marker id="dm-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" '
        'markerHeight="7" orient="auto-start-reverse">'
        '<path d="M0 0.5 L8 4 L0 7.5 z" class="dm-arrowhead"/></marker>',
        '</defs>',
    ]

    for g in groups:
        out.append(f'<rect class="dm-group" x="{g["x"]}" y="{g["y"]}" width="{g["w"]}" '
                   f'height="{g["h"]:.0f}" rx="5"/>')
        out.append(f'<text class="dm-stage" x="{g["x"] + 12}" y="{g["label_y"]}">{esc(g["title"])}</text>')

    # Arrows: straight down the spine, including across stage boundaries.
    for a, b in zip(nodes, nodes[1:]):
        if a["col"] != b["col"]:
            continue
        x = a["x"] + a["w"] / 2
        out.append(f'<line class="dm-edge" x1="{x}" y1="{a["y"] + a["h"]}" x2="{x}" '
                   f'y2="{b["y"] - 2}" marker-end="url(#dm-arrow)"/>')

    for n in nodes:
        cx = n["x"] + n["w"] / 2
        out.append(f'<g class="dm-node dm-{n["kind"]}">')
        out.append(f'<rect x="{n["x"]}" y="{n["y"]}" width="{n["w"]}" height="{n["h"]}" rx="4"/>')
        first_y = n["y"] + PAD_Y + FONT - 2
        out.append(f'<text x="{cx}" y="{first_y}" text-anchor="middle">')
        for i, line in enumerate(n["lines"]):
            prefix = "◆ " if (n["gate"] and i == 0) else ""
            dy = 0 if i == 0 else LINE_H
            out.append(f'<tspan x="{cx}" dy="{dy}">{esc(prefix + line)}</tspan>')
        out.append('</text></g>')

    out.append('</svg>')
    return "\n".join(out)

if __name__ == "__main__":
    print(render())

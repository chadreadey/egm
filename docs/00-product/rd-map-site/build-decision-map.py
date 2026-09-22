"""Generates the decision-map SVG for rd-map-site/decisions.html.

Build-time only: the page ships the emitted markup, so it needs no script and no CDN.
Geometry is computed here rather than hand-placed, so text can't drift out of its box.
"""

PAD_X, PAD_Y = 16, 14
LINE_H = 17
FONT = 13
NODE_W = 400
GAP = 22          # vertical gap between nodes inside a stage
STAGE_GAP = 30    # gap between stage groups
HEAD = 24         # stage label band
COL = {"L": 34, "R": 546}
CANVAS_W = 980

# kind: model | code | artifact | unbuilt ; gate=True draws the decision marker
STAGES = [
    ("L", "1 · Retrieve", [
        ("code", False, ["Build queries", "drug synonyms AND taxonomy outcome labels"]),
        ("code", False, ["Fetch PubMed + ClinicalTrials.gov", "capped at 20 records per query"]),
    ]),
    ("L", "2 · Screen", [
        ("model", False, ["Read 5 closed enums per record", "record_type · human_subjects · drug_role",
                          "evidence_type · results"]),
        ("artifact", False, ["Screening sheet, first match wins", "S-01 … S-05, escape S-99"]),
        ("code", True, ["Include, exclude, or park for review"]),
    ]),
    ("L", "3 · Classify", [
        ("model", False, ["Choose design column, outcome rows,", "population, geography, indication,",
                          "confidence 0–1"]),
        ("artifact", False, ["Taxonomy definitions and applies_to"]),
        ("code", True, ["Park below confidence 0.6", "or row inapplicable"]),
    ]),
    ("R", "4 · Matrix", [
        ("code", False, ["Count cells, score coverage,", "set evidence / partial / gap,", "flag payer gaps"]),
        ("code", False, ["Rank candidates: payer, then partial,", "then empty. Assign gap_type"]),
    ]),
    ("R", "5 · Synthesize", [
        ("code", True, ["Gate: more than 10% of the corpus", "unscreened? Say nothing"]),
        ("model", False, ["Write the gap question, why it matters,", "and a study design that would fill it"]),
        ("unbuilt", False, ["Validator: reject absolute absence,", "a named study, a barred dataset"]),
        ("unbuilt", False, ["Claim sentence computed from counts"]),
    ]),
    ("R", "6 · Research agenda", [
        ("model", False, ["Pick the future-research quote", "and its section"]),
        ("code", False, ["Verbatim check against source text"]),
    ]),
]

def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

def layout():
    """Returns (nodes, groups, height). Each column stacks its stages top-down."""
    nodes, groups = [], []
    y = {"L": 34, "R": 34}
    for col, title, items in STAGES:
        top = y[col]
        gy = top + HEAD
        placed = []
        for kind, gate, lines in items:
            h = PAD_Y * 2 + LINE_H * len(lines)
            placed.append({"x": COL[col], "y": gy, "w": NODE_W, "h": h,
                           "kind": kind, "gate": gate, "lines": lines, "col": col})
            gy += h + GAP
        gy -= GAP
        groups.append({"x": COL[col] - 14, "y": top, "w": NODE_W + 28,
                       "h": (gy - top) + PAD_Y, "title": title, "label_y": top + 15})
        nodes.extend(placed)
        y[col] = gy + PAD_Y + STAGE_GAP
    return nodes, groups, max(y.values()) + 6

def render():
    nodes, groups, height = layout()
    out = [
        f'<svg class="decision-map" viewBox="0 0 {CANVAS_W} {int(height)}" role="img" '
        f'aria-labelledby="dm-title dm-desc" xmlns="http://www.w3.org/2000/svg">',
        '<title id="dm-title">Decision boundary of an Evidence Gap Mapper run</title>',
        '<desc id="dm-desc">Six stages. Retrieval and the matrix are deterministic code. '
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

    # Arrows: straight down between consecutive nodes in the same column.
    for a, b in zip(nodes, nodes[1:]):
        if a["col"] != b["col"]:
            continue
        x = a["x"] + a["w"] / 2
        out.append(f'<line class="dm-edge" x1="{x}" y1="{a["y"] + a["h"]}" x2="{x}" '
                   f'y2="{b["y"] - 2}" marker-end="url(#dm-arrow)"/>')

    # The one cross-column edge: end of the left spine into the top of the right spine.
    last_l = [n for n in nodes if n["col"] == "L"][-1]
    first_r = [n for n in nodes if n["col"] == "R"][0]
    sx, sy = last_l["x"] + last_l["w"], last_l["y"] + last_l["h"] / 2
    ex, ey = first_r["x"], first_r["y"] + first_r["h"] / 2
    mid = (sx + ex) / 2
    out.append(f'<path class="dm-edge" d="M{sx} {sy:.0f} C{mid} {sy:.0f} {mid} {ey:.0f} {ex - 3} {ey:.0f}" '
               f'fill="none" marker-end="url(#dm-arrow)"/>')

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

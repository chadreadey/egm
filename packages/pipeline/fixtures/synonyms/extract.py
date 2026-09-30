#!/usr/bin/env python3
"""Regenerate biosimilar-names.json from the pharmacist-curated brand/generic spreadsheet.

Source spreadsheet (NOT checked into this repo — it lives outside the monorepo, e.g.
`~/Downloads/Dot Phrase Edits - RG.xlsx`): a pharmacist's dot-phrase editing worksheet with
one tab per therapeutic area. Only the brand-name and generic-name columns are public,
extractable facts; every other column (completion checkboxes, notes, indications, MOA,
free text) is that pharmacist's work product and must never be copied into this repo.

Usage:
    python3 extract.py /path/to/Dot\\ Phrase\\ Edits\\ -\\ RG.xlsx > biosimilar-names.json
    # or, with the default output path:
    python3 extract.py /path/to/Dot\\ Phrase\\ Edits\\ -\\ RG.xlsx

Requires: openpyxl (`python3 -c "import openpyxl"` to check).

Per-sheet layout notes (column order and header presence vary):
  - 'Inflammatory ', 'general', 'Transplant', 'rare', 'Cardio': explicit header row,
    columns (Brand, Generic, ...).
  - 'Neuro', 'Pulmonary', 'ID', 'Rx General': NO header row — row 1 is already data,
    columns (Brand, Generic, ...).
  - 'rare': ALSO carries a second, unrelated brand/generic pair in columns J/K on the
    same rows as the primary A/B pair (a second short list crammed into the same sheet).
  - 'ONC': brand and generic are swapped relative to their own header labels — the
    column labeled "generic" holds brand names and the column labeled "brand " holds
    generic names. There is also a third "Generic Drug" column; it is inconsistent
    (sometimes keeps a biosimilar suffix, sometimes strips it, sometimes fixes a typo),
    so it is treated as extra/redundant and ignored — the generic name is taken from the
    "brand " column only.
  - 'Sheet1': empty, skipped.

Rows are skipped when brand or generic is missing, or when the generic value is not a
usable name (e.g. a single stray bracket character from a corrupted cell).

Spelling corrections: the spreadsheet misspells some generic names ("dupilbumab"), and a
misspelled generic becomes a PubMed search term that finds almost nothing. The reviewed map
in `spelling-corrections.json` (misspelled base -> correct base) is applied to every row, so
a regeneration cannot bring a misspelling back. It corrects spelling only — never add a drug,
brand, salt form or synonym there. To add a correction, verify both spellings against RxNorm
(https://rxnav.nlm.nih.gov/REST/rxcui.json?name=<name>&search=2), add the pair, regenerate.

Tests (no spreadsheet needed): `python3 -m unittest test_extract`, run from this directory.
"""
from __future__ import annotations

import json
import re
import sys
from datetime import date, datetime, timezone
from pathlib import Path

CORRECTIONS_PATH = Path(__file__).parent / "spelling-corrections.json"

# (sheet name, brand_col_idx, generic_col_idx, header_row) — 0-based col idx, header_row is
# the 1-based row number of the header if present, else None (row 1 is already data).
SHEETS: list[tuple[str, int, int, int | None]] = [
    ("Inflammatory ", 0, 1, 1),
    ("Neuro", 0, 1, None),
    ("general", 0, 1, 1),
    ("rare", 0, 1, 1),  # primary A/B pair
    ("Pulmonary", 0, 1, None),
    ("ONC", 0, 1, 1),  # A="generic"-labeled col (actually brand), B="brand "-labeled col (actually generic)
    ("Transplant", 0, 1, 1),
    ("Cardio", 0, 1, 1),
    ("ID", 0, 1, None),
    ("Rx General", 0, 1, None),
]

# 'rare' sheet also carries a second brand/generic pair in columns J (9) / K (10), no header.
RARE_EXTRA_COLS = (9, 10)

SUFFIX_RE = re.compile(r"^(.+)-([a-z]{4})$")
DASH_NORMALIZE_RE = re.compile(r"\s*-\s*")


def clean(value: object) -> str | None:
    if value is None:
        return None
    s = str(value).replace("\xa0", " ")
    s = re.sub(r"\s+", " ", s).strip()
    return s or None


def title_case(s: str) -> str:
    """Title-case a brand name, preserving short all-caps tokens (AQ, XR, SC, ORS, ...)."""
    words = s.split(" ")
    out = []
    for w in words:
        if w.isupper() and len(w) <= 4:
            out.append(w)
        else:
            out.append(w[:1].upper() + w[1:].lower())
    return " ".join(out)


def split_base_suffix(generic_lower: str) -> tuple[str, str | None]:
    """Split a lowercase generic name into (base, suffix). Suffix is the FDA-style
    4-lowercase-letter biosimilar/nonproprietary suffix after the final hyphen, if present."""
    normalized = DASH_NORMALIZE_RE.sub("-", generic_lower)
    m = SUFFIX_RE.match(normalized)
    if m:
        return m.group(1), m.group(2)
    return normalized, None


def is_usable_name(s: str) -> bool:
    """Reject corrupted/garbage cell values that are not real names."""
    if len(s) < 2:
        return False
    if not re.search(r"[a-zA-Z]{2,}", s):
        return False
    return True


def load_corrections(path: Path = CORRECTIONS_PATH) -> dict[str, str]:
    """Load the reviewed map of misspelled base generic name -> correct spelling."""
    return json.loads(path.read_text())["corrections"]


def build_entries(pairs: list[tuple[str, str]], corrections: dict[str, str]) -> list[dict]:
    """Turn raw (brand, generic) cell pairs into the fixture's sorted, de-duplicated entries,
    respelling any base generic name found in `corrections`."""
    seen: set[tuple[str, str]] = set()
    entries = []
    for raw_brand, raw_generic in pairs:
        brand = title_case(raw_brand)
        generic_lower = raw_generic.lower()
        base, suffix = split_base_suffix(generic_lower)
        if base in corrections:
            base = corrections[base]
            generic_lower = f"{base}-{suffix}" if suffix else base
        # Keyed after correction: a respelled row may now repeat a correctly spelled one.
        key = (brand, generic_lower)
        if key in seen:
            continue
        seen.add(key)
        entries.append(
            {
                "brand": brand,
                "generic": generic_lower,
                "base": base,
                "suffix": suffix,
            }
        )

    entries.sort(key=lambda e: (e["base"], e["brand"]))
    return entries


def extract() -> dict:
    if len(sys.argv) < 2:
        print("usage: extract.py /path/to/spreadsheet.xlsx", file=sys.stderr)
        sys.exit(1)

    # Imported here so the name handling above can be imported and tested without openpyxl.
    import openpyxl

    xlsx_path = Path(sys.argv[1])
    wb = openpyxl.load_workbook(xlsx_path, data_only=True)

    pairs: list[tuple[str, str]] = []  # (raw_brand, raw_generic)

    for sheet_name, brand_idx, generic_idx, header_row in SHEETS:
        if sheet_name not in wb.sheetnames:
            print(f"warning: sheet {sheet_name!r} not found, skipping", file=sys.stderr)
            continue
        ws = wb[sheet_name]
        start_row = (header_row + 1) if header_row else 1
        for row in ws.iter_rows(min_row=start_row, max_row=ws.max_row):
            values = [c.value for c in row]
            brand = clean(values[brand_idx]) if brand_idx < len(values) else None
            generic = clean(values[generic_idx]) if generic_idx < len(values) else None
            if brand is None or generic is None:
                continue
            if not is_usable_name(brand) or not is_usable_name(generic):
                continue
            pairs.append((brand, generic))

        if sheet_name == "rare":
            col_a, col_b = RARE_EXTRA_COLS
            for row in ws.iter_rows(min_row=1, max_row=ws.max_row):
                values = [c.value for c in row]
                brand = clean(values[col_a]) if col_a < len(values) else None
                generic = clean(values[col_b]) if col_b < len(values) else None
                if brand is None or generic is None:
                    continue
                if not is_usable_name(brand) or not is_usable_name(generic):
                    continue
                pairs.append((brand, generic))

    return {
        "source": "pharmacist-curated brand/generic list, names only",
        "extracted": date.today().isoformat(),
        "entries": build_entries(pairs, load_corrections()),
    }


if __name__ == "__main__":
    result = extract()
    out_path = Path(__file__).parent / "biosimilar-names.json"
    out_path.write_text(json.dumps(result, indent=2) + "\n")
    n_suffixed = sum(1 for e in result["entries"] if e["suffix"] is not None)
    print(f"wrote {out_path} — {len(result['entries'])} entries, {n_suffixed} with suffixes", file=sys.stderr)

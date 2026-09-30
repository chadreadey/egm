"""Tests for extract.py's name handling. No spreadsheet and no network needed.

Run from this directory:
    python3 -m unittest test_extract
"""
from __future__ import annotations

import unittest

import extract


class BuildEntriesTest(unittest.TestCase):
    def test_corrects_a_misspelled_generic(self):
        entries = extract.build_entries([("DUPIXENT", "Dupilbumab")], {"dupilbumab": "dupilumab"})
        self.assertEqual(
            entries,
            [{"brand": "Dupixent", "generic": "dupilumab", "base": "dupilumab", "suffix": None}],
        )

    def test_corrects_the_stem_of_a_suffixed_generic_and_keeps_the_suffix(self):
        entries = extract.build_entries([("Libtayo", "cemiplimabr-rwlc")], {"cemiplimabr": "cemiplimab"})
        self.assertEqual(
            entries,
            [{"brand": "Libtayo", "generic": "cemiplimab-rwlc", "base": "cemiplimab", "suffix": "rwlc"}],
        )

    def test_a_corrected_row_that_repeats_a_correctly_spelled_row_is_dropped(self):
        entries = extract.build_entries(
            [("Gonal-f", "follitropin alfa"), ("Gonal-f", "follitriptin alfa")],
            {"follitriptin alfa": "follitropin alfa"},
        )
        self.assertEqual(
            entries,
            [{"brand": "Gonal-f", "generic": "follitropin alfa", "base": "follitropin alfa", "suffix": None}],
        )

    def test_a_corrected_row_sorts_with_its_corrected_family(self):
        entries = extract.build_entries(
            [("Emgality", "glacanezumab"), ("Simponi", "golimumab"), ("Neupogen", "filgrastim")],
            {"glacanezumab": "galcanezumab"},
        )
        self.assertEqual([e["base"] for e in entries], ["filgrastim", "galcanezumab", "golimumab"])

    def test_rows_without_a_correction_are_left_exactly_as_written(self):
        entries = extract.build_entries(
            [("Retacrit", "Epoetin alfa - epbx"), ("HUMIRA", "adalimumab")],
            {"dupilbumab": "dupilumab"},
        )
        self.assertEqual(
            entries,
            [
                {"brand": "Humira", "generic": "adalimumab", "base": "adalimumab", "suffix": None},
                {"brand": "Retacrit", "generic": "epoetin alfa - epbx", "base": "epoetin alfa", "suffix": "epbx"},
            ],
        )


class LoadCorrectionsTest(unittest.TestCase):
    def test_loads_the_reviewed_map_shipped_beside_the_script(self):
        corrections = extract.load_corrections()
        self.assertEqual(corrections["dupilbumab"], "dupilumab")


if __name__ == "__main__":
    unittest.main()

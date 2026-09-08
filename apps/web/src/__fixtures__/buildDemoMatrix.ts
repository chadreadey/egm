/**
 * Fixture-only matrix builder, deliberately self-contained.
 *
 * A sibling unit is concurrently implementing `buildMatrix()` in `@egm/shared` — per
 * this unit's brief, apps/web must not depend on that work landing or on its exact
 * shape. This file exists ONLY to turn a small hand-authored `Study[]` fixture into a
 * `Matrix` object for the demo/tests; it is not imported by any component (components
 * take a `Matrix` as a prop, per the brief) and is not exported outside `__fixtures__`.
 * The logic mirrors docs/01-architecture/data-model.md ("Matrix as a pure function")
 * and ADR-007/009/010/012, independently re-derived for this narrow fixture use.
 */
import type {
  CellCoverage,
  CellState,
  Classification,
  DesignCode,
  Matrix,
  MatrixCell,
  OutcomeCode,
  Study,
  Taxonomy,
} from "@egm/shared";

function emptyCoverage(): CellCoverage {
  return { adult: false, pediatric: false, us: false, ex_us: false, indications: [] };
}

function isCountable(study: Study): study is Study & { classification: Classification } {
  return study.screen?.include === true && study.classification !== undefined && study.needs_review !== true;
}

function accumulate(coverage: CellCoverage, c: Classification): void {
  if (c.population === "adult" || c.population === "mixed") coverage.adult = true;
  if (c.population === "pediatric" || c.population === "mixed") coverage.pediatric = true;
  if (c.geography === "US" || c.geography === "multinational") coverage.us = true;
  if (c.geography === "non-US" || c.geography === "multinational") coverage.ex_us = true;
  const indication = c.indication.trim();
  if (indication !== "" && indication !== "unclear" && !coverage.indications.includes(indication)) {
    coverage.indications.push(indication);
  }
}

function isComplete(coverage: CellCoverage): boolean {
  return coverage.adult && coverage.pediatric && coverage.us && coverage.ex_us;
}

function isPrimaryEvidence(taxonomy: Taxonomy, designCode: DesignCode): boolean {
  return taxonomy.gap_rules.primary_evidence_columns.includes(designCode);
}

function cellState(taxonomy: Taxonomy, cell: MatrixCell): CellState {
  if (cell.count === 0) return isPrimaryEvidence(taxonomy, cell.design) ? "gap" : "not_scoreable";
  return isComplete(cell.coverage) ? "evidence" : "partial";
}

export function buildDemoMatrix(studies: Study[], taxonomy: Taxonomy): Matrix {
  const rows: OutcomeCode[] = taxonomy.outcomes.map((o) => o.code);
  const designs: DesignCode[] = taxonomy.designs.map((d) => d.code);
  const countable = studies.filter(isCountable);

  const key = (outcome: OutcomeCode, design: DesignCode): string => `${outcome} ${design}`;
  const cells = new Map<string, MatrixCell>();
  const ordered: MatrixCell[] = [];
  for (const outcome of rows) {
    for (const design of designs) {
      const cell: MatrixCell = {
        outcome,
        design,
        count: 0,
        study_ids: [],
        state: "gap",
        coverage: emptyCoverage(),
        flags: [],
      };
      cells.set(key(outcome, design), cell);
      ordered.push(cell);
    }
  }

  for (const study of countable) {
    const c = study.classification;
    for (const outcome of c.outcomes) {
      const cell = cells.get(key(outcome, c.design));
      if (cell === undefined) continue;
      if (!cell.study_ids.includes(study.id)) cell.study_ids.push(study.id);
      cell.count += 1;
      accumulate(cell.coverage, c);
    }
  }

  for (const cell of ordered) {
    cell.state = cellState(taxonomy, cell);
    if (cell.state === "not_scoreable") {
      cell.coverage = emptyCoverage();
      cell.flags = [];
    } else if (cell.state === "partial") {
      cell.flags.push("partial_coverage");
    }
  }

  const payerColumns = taxonomy.designs.filter((d) => d.payer_relevant === true).map((d) => d.code);
  const payerGapRows: OutcomeCode[] = [];
  for (const outcome of rows) {
    const emptyPayerCells = payerColumns
      .map((design) => cells.get(key(outcome, design)))
      .filter((cell): cell is MatrixCell => cell !== undefined && cell.count === 0);
    if (emptyPayerCells.length === 0) continue;
    payerGapRows.push(outcome);
    for (const cell of emptyPayerCells) {
      if (cell.state === "not_scoreable") continue;
      if (!cell.flags.includes("payer_gap")) cell.flags.push("payer_gap");
    }
  }

  return {
    taxonomy_version: taxonomy.version,
    outcomes: rows,
    designs,
    cells: ordered,
    payer_gap_rows: payerGapRows,
  };
}

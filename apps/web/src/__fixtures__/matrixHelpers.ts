import type { CellCoverage, CellState, Matrix, MatrixCell } from "@egm/shared";

export function makeCoverage(overrides: Partial<CellCoverage> = {}): CellCoverage {
  return { adult: false, pediatric: false, us: false, ex_us: false, indications: [], ...overrides };
}

export function makeCell(overrides: Partial<MatrixCell> & { outcome: string; design: string }): MatrixCell {
  const state: CellState = overrides.state ?? "gap";
  return {
    count: 0,
    study_ids: [],
    coverage: makeCoverage(),
    flags: [],
    ...overrides,
    state,
  };
}

export function makeMatrix(cells: MatrixCell[], overrides: Partial<Matrix> = {}): Matrix {
  const outcomes = [...new Set(cells.map((c) => c.outcome))];
  const designs = [...new Set(cells.map((c) => c.design))];
  return {
    taxonomy_version: "test-v1",
    outcomes,
    designs,
    cells,
    payer_gap_rows: [],
    ...overrides,
  };
}

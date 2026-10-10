import type { Matrix, MatrixCell } from "@egm/shared";

export interface CellPos { row: number; col: number }
export type NavKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));

export function moveFocus(pos: CellPos, key: NavKey, ctrl: boolean, rows: number, cols: number): CellPos {
  switch (key) {
    case "ArrowUp": return { row: clamp(pos.row - 1, rows - 1), col: pos.col };
    case "ArrowDown": return { row: clamp(pos.row + 1, rows - 1), col: pos.col };
    case "ArrowLeft": return { row: pos.row, col: clamp(pos.col - 1, cols - 1) };
    case "ArrowRight": return { row: pos.row, col: clamp(pos.col + 1, cols - 1) };
    case "Home": return ctrl ? { row: 0, col: 0 } : { row: pos.row, col: 0 };
    case "End": return ctrl ? { row: rows - 1, col: cols - 1 } : { row: pos.row, col: cols - 1 };
  }
}

export function cellAt(matrix: Matrix, pos: CellPos): MatrixCell | undefined {
  const outcome = matrix.outcomes[pos.row];
  const design = matrix.designs[pos.col];
  return matrix.cells.find((c) => c.outcome === outcome && c.design === design);
}

export function posOf(matrix: Matrix, outcome: string, design: string): CellPos | null {
  const row = matrix.outcomes.indexOf(outcome);
  const col = matrix.designs.indexOf(design);
  return row < 0 || col < 0 ? null : { row, col };
}

export function adjacentGap(matrix: Matrix, from: CellPos | null, dir: 1 | -1): CellPos | null {
  const cols = matrix.designs.length;
  const gaps: number[] = [];
  matrix.outcomes.forEach((_, row) =>
    matrix.designs.forEach((_, col) => {
      if (cellAt(matrix, { row, col })?.state === "gap") gaps.push(row * cols + col);
    }),
  );
  if (gaps.length === 0) return null;
  const idx = from === null ? (dir === 1 ? -1 : Infinity) : from.row * cols + from.col;
  const next = dir === 1
    ? (gaps.find((g) => g > idx) ?? gaps[0]!)
    : ([...gaps].reverse().find((g) => g < idx) ?? gaps[gaps.length - 1]!);
  return { row: Math.floor(next / cols), col: next % cols };
}

// SQLite-backed run store (EGM-3/EGM-12). Stores the full `MapRun` as JSON — no relational
// decomposition in M1 (see the ticket). `EGM_DB_PATH` selects the file; defaults to
// `./data/egm.db`, whose parent directory is created if missing.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import type { MapRun, MapRunInput, RunStatus } from "@egm/shared";

export interface RunRow {
  id: string;
  created_at: string;
  status: RunStatus;
  input_json: string;
  run_json: string;
}

export interface FeedbackInput {
  cell?: string;
  study_ref?: string;
  type: "missed_study" | "misclassified" | "other";
  note: string;
}

export interface FeedbackRow extends FeedbackInput {
  id: number;
  run_id: string;
  created_at: string;
}

export interface RunListItem {
  id: string;
  created_at: string;
  status: RunStatus;
  subjects: string[];
}

export interface Store {
  insertRun(id: string, input: MapRunInput, createdAt: string): void;
  updateRun(run: MapRun): void;
  getRun(id: string): MapRun | undefined;
  listRuns(): RunListItem[];
  insertFeedback(runId: string, feedback: FeedbackInput, createdAt: string): FeedbackRow;
  listFeedback(runId: string): FeedbackRow[];
  close(): void;
}

export function createStore(dbPath: string = process.env.EGM_DB_PATH ?? "./data/egm.db"): Store {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL,
      input_json TEXT NOT NULL,
      run_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      cell TEXT,
      study_ref TEXT,
      type TEXT NOT NULL,
      note TEXT NOT NULL
    );
  `);

  const insertStmt = db.prepare(
    "INSERT INTO runs (id, created_at, status, input_json, run_json) VALUES (@id, @created_at, @status, @input_json, @run_json)",
  );
  const updateStmt = db.prepare("UPDATE runs SET status = @status, run_json = @run_json WHERE id = @id");
  const getStmt = db.prepare("SELECT * FROM runs WHERE id = ?");
  const listStmt = db.prepare("SELECT * FROM runs ORDER BY created_at DESC");
  const insertFeedbackStmt = db.prepare(
    "INSERT INTO feedback (run_id, created_at, cell, study_ref, type, note) VALUES (@run_id, @created_at, @cell, @study_ref, @type, @note)",
  );
  const listFeedbackStmt = db.prepare("SELECT * FROM feedback WHERE run_id = ? ORDER BY id ASC");

  return {
    insertRun(id, input, createdAt) {
      const placeholderRun: MapRun = {
        id,
        created_at: createdAt,
        input,
        taxonomy_version: "",
        model_id: "",
        prompt_hashes: {},
        queries: [],
        candidates_count: 0,
        included_count: 0,
        studies: [],
        gaps: [],
        research_agenda: [],
        status: "queued",
        timings: {},
      };
      insertStmt.run({
        id,
        created_at: createdAt,
        status: "queued",
        input_json: JSON.stringify(input),
        run_json: JSON.stringify(placeholderRun),
      });
    },

    updateRun(run) {
      updateStmt.run({ id: run.id, status: run.status, run_json: JSON.stringify(run) });
    },

    getRun(id) {
      const row = getStmt.get(id) as RunRow | undefined;
      if (!row) return undefined;
      return JSON.parse(row.run_json) as MapRun;
    },

    listRuns() {
      const rows = listStmt.all() as RunRow[];
      return rows.map((row) => {
        const input = JSON.parse(row.input_json) as MapRunInput;
        return { id: row.id, created_at: row.created_at, status: row.status, subjects: input.subjects };
      });
    },

    insertFeedback(runId, feedback, createdAt) {
      const info = insertFeedbackStmt.run({
        run_id: runId,
        created_at: createdAt,
        cell: feedback.cell ?? null,
        study_ref: feedback.study_ref ?? null,
        type: feedback.type,
        note: feedback.note,
      });
      const row: FeedbackRow = { id: Number(info.lastInsertRowid), run_id: runId, created_at: createdAt, type: feedback.type, note: feedback.note };
      if (feedback.cell !== undefined) row.cell = feedback.cell;
      if (feedback.study_ref !== undefined) row.study_ref = feedback.study_ref;
      return row;
    },

    listFeedback(runId) {
      const rows = listFeedbackStmt.all(runId) as Array<{
        id: number;
        run_id: string;
        created_at: string;
        cell: string | null;
        study_ref: string | null;
        type: FeedbackInput["type"];
        note: string;
      }>;
      return rows.map((r) => {
        const row: FeedbackRow = { id: r.id, run_id: r.run_id, created_at: r.created_at, type: r.type, note: r.note };
        if (r.cell !== null) row.cell = r.cell;
        if (r.study_ref !== null) row.study_ref = r.study_ref;
        return row;
      });
    },

    close() {
      db.close();
    },
  };
}

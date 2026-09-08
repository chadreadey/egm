import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../App";
import { FakeEventSource } from "./fakeEventSource";
import { makeRun } from "./testRun";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Submits the InputRail form with a drug name, awaiting the run_id POST to resolve. */
async function submitDrug(user: ReturnType<typeof userEvent.setup>, drug = "drugX") {
  const input = screen.getByLabelText(/drug/i);
  await user.type(input, drug);
  await user.click(screen.getByRole("button", { name: /run map/i }));
}

describe("live run wiring", () => {
  beforeEach(() => {
    FakeEventSource.reset();
    vi.stubGlobal("EventSource", FakeEventSource as unknown as typeof EventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("submits, streams events through the tracker, then renders the fetched matrix", async () => {
    const user = userEvent.setup();
    const run = makeRun();

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") return jsonResponse(200, []);
      if (url === "/api/runs" && method === "POST") return jsonResponse(202, { run_id: "r1" });
      if (url === "/api/runs/r1" && method === "GET") return jsonResponse(200, run);
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await submitDrug(user);

    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const es = FakeEventSource.latest();
    expect(es.url).toBe("/api/runs/r1/events");

    es.emit("step", { step: "retrieve", status: "started" });
    await waitFor(() => {
      const tracker = screen.getByRole("list", { name: /agent pipeline progress/i });
      expect(within(tracker).getByText("Retrieve")).toBeInTheDocument();
    });

    es.emit("step", { step: "retrieve", status: "done", counts: { candidates: 2 }, ms: 10 });
    es.emit("step", { step: "screen", status: "done", counts: { included: 2 }, ms: 5 });
    es.emit("step", { step: "classify", status: "done", counts: { classified: 2 }, ms: 5 });
    es.emit("step", { step: "matrix", status: "done", counts: { cells: 48 }, ms: 1 });
    es.emit("step", { step: "synthesize", status: "done", counts: { gaps: 0 }, ms: 5 });
    es.emit("step", { step: "research_agenda", status: "done", counts: { items: 1 }, ms: 5 });

    // Terminal event closes the stream and triggers the GET /api/runs/r1 fetch.
    await waitFor(() => expect(es.closed).toBe(true));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /research agenda from reviews/i })).toBeInTheDocument();
    });

    // 8 taxonomy_v1 outcome rows, all applicable to the M1 biosimilar subject.
    const matrixGrid = screen.getByRole("grid", { name: /evidence gap matrix/i });
    const rowHeaders = within(matrixGrid).getAllByRole("rowheader");
    expect(rowHeaders).toHaveLength(8);

    // The research-agenda quote is attributed, not presented as this tool's own gap.
    expect(screen.getByText(/future studies should assess long-term immunogenicity/i)).toBeInTheDocument();
    expect(screen.getByText(/a randomized trial of drugx after switching/i)).toBeInTheDocument();

    // Needs-review tray shows the flagged study and its reason.
    expect(screen.getByText(/needs review/i)).toBeInTheDocument();
    expect(screen.getByText(/low classification confidence/i)).toBeInTheDocument();

    // The masthead shows the run's own model_id (ADR-018) — "test-model" per makeRun().
    expect(screen.getByText(/model test-model/i)).toBeInTheDocument();
  });

  it("shows the server's own message on a 400 (context too long)", async () => {
    const user = userEvent.setup();
    const serverMessage = "context must be at most 200 characters — do not enter patient information";

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") return jsonResponse(200, []);
      if (url === "/api/runs" && method === "POST") return jsonResponse(400, { error: { message: serverMessage } });
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await submitDrug(user);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(serverMessage);
    });
  });

  it("shows the API-key recovery copy on a 503 config error, naming the exact missing var and profile", async () => {
    const user = userEvent.setup();

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") return jsonResponse(200, []);
      if (url === "/api/runs" && method === "POST") {
        return jsonResponse(503, {
          error: {
            class: "config",
            message: "GROQ_API_KEY is not configured on the server; profile 'groq' is unavailable",
          },
        });
      }
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await submitDrug(user);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/GROQ_API_KEY/);
      expect(screen.getByRole("alert")).toHaveTextContent(/groq/);
      expect(screen.getByRole("alert")).toHaveTextContent(/restart/i);
    });
  });

  it("shows the circuit-breaker copy — and never the word 'timeout' — for a circuit_open failure", async () => {
    const user = userEvent.setup();
    const failedRun = makeRun({
      status: "failed",
      error: { class: "circuit_open", message: "NCBI circuit open after 5 consecutive failures" },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") return jsonResponse(200, []);
      if (url === "/api/runs" && method === "POST") return jsonResponse(202, { run_id: "r1" });
      if (url === "/api/runs/r1" && method === "GET") return jsonResponse(200, failedRun);
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await submitDrug(user);

    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const es = FakeEventSource.latest();
    es.emit("step", { step: "retrieve", status: "failed" });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/paused for a cooldown/i);
    });
    expect(document.body.textContent?.toLowerCase()).not.toContain("timeout");
  });

  it("shows the quarantined-batch count on a partial run", async () => {
    const user = userEvent.setup();
    const partialRun = makeRun({
      status: "partial",
      quarantined_batches: [
        { stage: "screen", class: "parse_error", message: "batch failed twice", prompt_hash: "abc", record_ids: ["S-9"] },
        { stage: "classify", class: "validation_error", message: "batch failed twice", prompt_hash: "def", record_ids: ["S-10"] },
      ],
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") return jsonResponse(200, []);
      if (url === "/api/runs" && method === "POST") return jsonResponse(202, { run_id: "r1" });
      if (url === "/api/runs/r1" && method === "GET") return jsonResponse(200, partialRun);
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await submitDrug(user);

    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const es = FakeEventSource.latest();
    es.emit("step", { step: "research_agenda", status: "done", counts: { items: 1 } });

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/2 batches/i);
    });
    expect(screen.getByRole("link", { name: /needs-review/i })).toBeInTheDocument();
  });

  it("reopening an in-progress run from the library resubscribes to its SSE stream and shows the progress bar (reload survival)", async () => {
    const inProgressRun = makeRun({ id: "r1", status: "screening", created_at: "2026-09-07T00:00:00.000Z" });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") {
        return jsonResponse(200, [
          { id: "r1", created_at: inProgressRun.created_at, status: "screening", subjects: ["drugX"] },
        ]);
      }
      if (url === "/api/runs/r1" && method === "GET") return jsonResponse(200, inProgressRun);
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    // The library shows the still-running run as "in progress", not its raw internal status.
    const openButton = await screen.findByRole("button", { name: /in progress/i });
    expect(screen.queryByRole("button", { name: /screening/i })).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(openButton);

    // Reopening resubscribes to the run's own event stream (the queue replays history) rather
    // than treating it as finished.
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const es = FakeEventSource.latest();
    expect(es.url).toBe("/api/runs/r1/events");

    es.emit("step", { step: "retrieve", status: "done", counts: { candidates: 4, queries: 4 } });
    es.emit("step", { step: "screen", status: "started" });
    es.emit("step", { step: "screen", status: "progress", counts: { done: 6, total: 12 } });

    await waitFor(() => {
      expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
      expect(screen.getByText(/screening 6 of 12 abstracts/i)).toBeInTheDocument();
    });
  });
});

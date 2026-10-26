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
  await user.click(screen.getByRole("button", { name: /new run/i }));
  const input = screen.getByLabelText(/^drug$/i);
  await user.type(input, drug);
  await user.click(screen.getByRole("button", { name: /run map/i }));
}

describe("live run wiring", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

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

    // Wait for the fetched run: only live data shows the run's own model_id (ADR-018) and subject.
    expect(await screen.findByText(/model test-model/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "drugX" })).toBeInTheDocument();

    // 8 taxonomy_v1 outcome rows, all applicable to the M1 biosimilar subject.
    const matrixGrid = screen.getByRole("grid", { name: /evidence gap matrix/i });
    const rowHeaders = within(matrixGrid).getAllByRole("rowheader");
    expect(rowHeaders).toHaveLength(8);

    await waitFor(() => expect(screen.getByRole("tab", { name: /research agenda/i })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: /research agenda/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /research agenda from reviews/i })).toBeInTheDocument();
    });

    // The research-agenda quote is attributed, not presented as this tool's own gap.
    expect(screen.getByText(/future studies should assess long-term immunogenicity/i)).toBeInTheDocument();
    expect(screen.getByText(/a randomized trial of drugx after switching/i)).toBeInTheDocument();

    // Needs-review tray shows the flagged study and its reason.
    await user.click(screen.getByRole("tab", { name: /review/i }));
    expect(screen.getByText(/needs review/i)).toBeInTheDocument();
    expect(screen.getByText(/low classification confidence/i)).toBeInTheDocument();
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
    const link = await screen.findByRole("link", { name: /needs-review/i });
    await waitFor(() => expect(screen.getByRole("tab", { name: /review/i })).toBeInTheDocument());
    expect(screen.getByRole("tab", { name: /review/i })).toHaveAttribute("aria-selected", "false");
    await user.click(link);
    expect(screen.getByRole("tab", { name: /review/i })).toHaveAttribute("aria-selected", "true");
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

    // The full run library is a workbench feature.
    render(<App workbench />);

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
  it("switching runs A -> B fetches each run once and keeps exactly one live subscription", async () => {
    const runA = makeRun({ id: "rA", status: "screening", input: { subjects: ["alphaDrug"] } });
    const runB = makeRun({ id: "rB", status: "screening", input: { subjects: ["betaDrug"] } });
    const getCalls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") {
        return jsonResponse(200, [
          { id: "rA", created_at: runA.created_at, status: "screening", subjects: ["alphaDrug"] },
          { id: "rB", created_at: runB.created_at, status: "screening", subjects: ["betaDrug"] },
        ]);
      }
      if (url === "/api/runs/rA" || url === "/api/runs/rB") {
        getCalls.push(url);
        return jsonResponse(200, url.endsWith("rA") ? runA : runB);
      }
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", "/?run=rA");

    // The full run library is a workbench feature.
    render(<App workbench />);
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /betaDrug/ }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));

    expect(getCalls).toEqual(["/api/runs/rA", "/api/runs/rB"]);
    expect(FakeEventSource.instances[0]!.closed).toBe(true);
    expect(FakeEventSource.instances[1]!.closed).toBe(false);
  });

  it("a failed submit shows no demo matrix, no illustrative caveat, and says the run failed", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") return jsonResponse(200, []);
      if (url === "/api/runs" && method === "POST") return jsonResponse(400, { error: { message: "bad input" } });
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await submitDrug(user);

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("bad input"));
    expect(screen.queryAllByRole("gridcell")).toHaveLength(0);
    expect(screen.queryByText(/illustrative data/i)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /run failed/i })).toBeInTheDocument();
  });

  it("while a run is submitting, the center shows an empty state instead of the demo matrix", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") return jsonResponse(200, []);
      if (url === "/api/runs" && method === "POST") return new Promise<Response>(() => {});
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await submitDrug(user);

    expect(await screen.findByText(/mapping evidence/i)).toBeInTheDocument();
    expect(screen.queryAllByRole("gridcell")).toHaveLength(0);
  });

  it("submitting from the demo does not add a duplicate history entry", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/runs" && method === "GET") return jsonResponse(200, []);
      if (url === "/api/runs" && method === "POST") return jsonResponse(400, { error: { message: "nope" } });
      throw new Error(`unhandled fetch: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const push = vi.spyOn(window.history, "pushState");

    render(<App />);
    await submitDrug(user);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(push).not.toHaveBeenCalled();
  });
});

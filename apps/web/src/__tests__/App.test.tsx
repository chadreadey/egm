import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../App";
import { setMediaWidth } from "./media";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const featured = { id: "f1", created_at: "2026-09-07T00:00:00.000Z", status: "done", subjects: ["tamoxifen"] };
const other = { id: "o1", created_at: "2026-09-06T00:00:00.000Z", status: "done", subjects: ["verapamil"] };

/** Answers the read-only routes the page loads on mount; anything else is a test failure. */
function stubApi(session = { workbench: false, login: true }) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/featured") return jsonResponse(200, [featured]);
    if (url === "/api/runs") return session.workbench ? jsonResponse(200, [featured, other]) : jsonResponse(401, { error: { message: "unauthorized" } });
    if (url === "/api/session") return jsonResponse(200, session);
    if (url === "/api/providers") return jsonResponse(200, { default: "claude", profiles: [{ id: "claude", label: "Claude", available: true }] });
    throw new Error(`unhandled fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("App: public page vs workbench", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("the public page lists only the example runs, never calls GET /api/runs, and hides the Model select", async () => {
    const user = userEvent.setup();
    const fetchMock = stubApi();
    render(<App workbench={false} />);

    expect(await screen.findByRole("heading", { name: /example runs/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /tamoxifen/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /verapamil/i })).not.toBeInTheDocument();
    // The illustrative demo still loads.
    expect(screen.getByText(/illustrative data/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /new run/i }));
    expect(screen.getByText(/allows a few runs per day/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^model$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/sign out/i)).not.toBeInTheDocument();
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls).not.toContain("/api/runs");
    expect(urls).not.toContain("/api/providers");
  });

  it("the workbench lists every run, shows the Model select, and offers sign-out", async () => {
    const user = userEvent.setup();
    stubApi({ workbench: true, login: true });
    render(<App workbench />);

    expect(await screen.findByRole("heading", { name: /^runs$/i })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /verapamil/i })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /sign out/i })).toHaveAttribute("href", "/logout");
    await user.click(screen.getByRole("button", { name: /new run/i }));
    expect(screen.getByLabelText(/^model$/i)).toBeInTheDocument();
  });
});

afterEach(() => window.history.replaceState(null, "", "/"));

describe("App shell", () => {
  it("renders the three panes", () => {
    render(<App />);
    expect(screen.getByRole("navigation", { name: /workspace/i })).toBeInTheDocument();
    expect(screen.getByRole("grid", { name: /evidence gap matrix/i })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: /cell detail/i })).toHaveTextContent(/select a cell/i);
  });

  it("selecting a cell fills the detail panel and writes the URL", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("gridcell", { name: /Clinical effectiveness by Randomized controlled trial/i }));
    expect(screen.getByRole("heading", { name: /Clinical effectiveness × Randomized controlled trial/i })).toBeInTheDocument();
    expect(window.location.search).toBe("?cell=EFF.RCT");
  });

  it("restores selection and tab from the URL; ignores an unknown cell", () => {
    window.history.replaceState(null, "", "/?cell=EFF.RCT&tab=provenance");
    const { unmount } = render(<App />);
    expect(screen.getByRole("tab", { name: /provenance/i })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: /Clinical effectiveness × Randomized controlled trial/i })).toBeInTheDocument();
    unmount();
    window.history.replaceState(null, "", "/?cell=NOPE.XX");
    render(<App />);
    expect(screen.getByRole("complementary", { name: /cell detail/i })).toHaveTextContent(/select a cell/i);
  });

  it("falls back to the Matrix tab when the URL names a live-only tab in demo mode", () => {
    window.history.replaceState(null, "", "/?tab=review");
    render(<App />);
    expect(screen.getByRole("tab", { name: /matrix/i })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("grid", { name: /evidence gap matrix/i })).toBeInTheDocument();
  });

  it("New run swaps the center for the form; Cancel returns", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /new run/i }));
    expect(screen.getByRole("region", { name: /start a run/i })).toBeInTheDocument();
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /cancel/i }));
    expect(screen.getByRole("grid")).toBeInTheDocument();
  });

  it("keeps the illustrative-data caveat visible", () => {
    render(<App />);
    expect(screen.getByText(/illustrative data/i)).toBeInTheDocument();
  });
  it("places the legend under the matrix", () => {
    render(<App />);
    const grid = screen.getByRole("grid", { name: /evidence gap matrix/i });
    const legend = screen.getByRole("list", { name: /matrix legend/i });
    expect(grid.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe("narrow rail overlay", () => {
    afterEach(() => setMediaWidth(1440));

    it("closes via the close button", async () => {
      setMediaWidth(800);
      const user = userEvent.setup();
      render(<App />);
      const menu = screen.getByRole("button", { name: "Menu" });
      expect(menu).toHaveAttribute("aria-controls", "rail-overlay");
      await user.click(menu);
      expect(screen.getByRole("navigation", { name: /workspace/i })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Close menu" }));
      expect(screen.queryByRole("navigation", { name: /workspace/i })).not.toBeInTheDocument();
    });

    it("closes via Escape and via the backdrop", async () => {
      setMediaWidth(800);
      const user = userEvent.setup();
      render(<App />);
      await user.click(screen.getByRole("button", { name: "Menu" }));
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("navigation", { name: /workspace/i })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Menu" }));
      await user.click(screen.getByRole("button", { name: /close menu backdrop/i }));
      expect(screen.queryByRole("navigation", { name: /workspace/i })).not.toBeInTheDocument();
    });
  });
});

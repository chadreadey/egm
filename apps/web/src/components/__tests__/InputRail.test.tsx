// InputRail's Model select (ADR-018): populated from GET /api/providers, default preselected,
// unavailable profiles shown disabled with "(no key)", and the chosen profile id passed through
// on submit. Tests stub global fetch — never a real network call.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InputRail } from "../InputRail";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const PROVIDERS_BODY = {
  default: "groq",
  profiles: [
    { id: "groq", label: "Groq (open-weight)", model: "openai/gpt-oss-120b", available: true },
    { id: "claude", label: "Claude", model: "claude-sonnet-5", available: false, missing: "ANTHROPIC_API_KEY" },
    { id: "openai", label: "OpenAI", model: "gpt-5", available: false, missing: "OPENAI_API_KEY" },
  ],
};

describe("InputRail — Model select", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("populates options from GET /api/providers with the default preselected and unavailable options disabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(200, PROVIDERS_BODY)),
    );

    render(<InputRail onSubmit={() => {}} disabled={false} />);

    const select = (await screen.findByLabelText(/model/i)) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("groq"));

    const claudeOption = screen.getByRole("option", { name: /claude \(no key\)/i }) as HTMLOptionElement;
    expect(claudeOption.disabled).toBe(true);

    const kimiOption = screen.getByRole("option", { name: /groq \(open-weight\)/i }) as HTMLOptionElement;
    expect(kimiOption.disabled).toBe(false);

    expect(screen.getByText(/recorded in the run's provenance/i)).toBeInTheDocument();
  });

  it("preselects whatever GET /api/providers reports as default (openai, per the current server default)", async () => {
    const OPENAI_DEFAULT_BODY = {
      default: "openai",
      profiles: [
        { id: "claude", label: "Claude", model: "claude-sonnet-5", available: false, missing: "ANTHROPIC_API_KEY" },
        { id: "openai", label: "OpenAI", model: "gpt-5", available: true },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(200, OPENAI_DEFAULT_BODY)),
    );

    render(<InputRail onSubmit={() => {}} disabled={false} />);

    const select = (await screen.findByLabelText(/model/i)) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("openai"));
  });

  it("submits with the selected provider id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(200, PROVIDERS_BODY)),
    );
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<InputRail onSubmit={onSubmit} disabled={false} />);

    const select = (await screen.findByLabelText(/model/i)) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("groq"));

    await user.type(screen.getByLabelText(/^drug$/i), "ustekinumab");
    await user.click(screen.getByRole("button", { name: /run map/i }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ subjects: ["ustekinumab"] }), "groq");
  });

  it("degrades gracefully when GET /api/providers fails — the rest of the form still works", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<InputRail onSubmit={onSubmit} disabled={false} />);

    await user.type(screen.getByLabelText(/^drug$/i), "ustekinumab");
    await user.click(screen.getByRole("button", { name: /run map/i }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ subjects: ["ustekinumab"] }), "");
  });
});

describe("InputRail — Drug role scope", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends no drug_roles by default and comparator + one_arm_of_many for the Comparator preset", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, PROVIDERS_BODY)));
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<InputRail onSubmit={onSubmit} disabled={false} />);

    await user.type(screen.getByRole("textbox", { name: /^drug$/i }), "tamoxifen");
    await user.click(screen.getByRole("button", { name: /run map/i }));
    expect(onSubmit.mock.calls[0]![0]).toEqual({ subjects: ["tamoxifen"] });

    await user.selectOptions(screen.getByLabelText(/drug role/i), "comparator");
    await user.click(screen.getByRole("button", { name: /run map/i }));
    expect(onSubmit.mock.calls[1]![0]).toEqual({ subjects: ["tamoxifen"], drug_roles: ["comparator", "one_arm_of_many"] });
  });

  it("keeps switching and multi-arm studies in the Studied drug preset, dropping only comparator-only records", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, PROVIDERS_BODY)));
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<InputRail onSubmit={onSubmit} disabled={false} />);

    await user.type(screen.getByRole("textbox", { name: /^drug$/i }), "ustekinumab");
    await user.selectOptions(screen.getByLabelText(/drug role/i), "intervention");
    await user.click(screen.getByRole("button", { name: /run map/i }));
    expect(onSubmit.mock.calls[0]![0]).toEqual({
      subjects: ["ustekinumab"],
      drug_roles: ["intervention", "switched_from", "switched_to", "one_arm_of_many"],
    });
  });

  it("offers a strict comparator option that keeps only records where the drug is the comparator arm", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, PROVIDERS_BODY)));
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<InputRail onSubmit={onSubmit} disabled={false} />);

    await user.type(screen.getByRole("textbox", { name: /^drug$/i }), "tamoxifen");
    await user.selectOptions(screen.getByLabelText(/drug role/i), "comparator_only");
    expect(screen.getByRole("option", { name: /comparator arm only/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /run map/i }));
    expect(onSubmit.mock.calls[0]![0]).toEqual({ subjects: ["tamoxifen"], drug_roles: ["comparator"] });
  });

  it("says that free-text context is recorded but does not filter the map", () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, PROVIDERS_BODY)));
    render(<InputRail onSubmit={() => {}} disabled={false} />);
    expect(screen.getByText(/recorded with the run.*does not filter/i)).toBeInTheDocument();
  });
});

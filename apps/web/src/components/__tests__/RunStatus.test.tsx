import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RunStatus, errorCopy } from "../RunStatus";

describe("errorCopy", () => {
  it("maps every known error class to plain-words copy", () => {
    expect(errorCopy({ class: "rate_limit", message: "raw" })).toMatch(/rate-limiting/i);
    expect(errorCopy({ class: "upstream_5xx", message: "raw" })).toMatch(/server error/i);
    expect(errorCopy({ class: "circuit_open", message: "raw" })).toMatch(/cooldown/i);
    expect(errorCopy({ class: "timeout", message: "raw" })).toMatch(/timed out/i);
    expect(errorCopy({ class: "parse_error", message: "raw" })).toMatch(/quarantined/i);
    expect(errorCopy({ class: "validation_error", message: "raw" })).toMatch(/quarantined/i);
    expect(errorCopy({ class: "config", message: "raw" })).toMatch(/\.env/);
  });

  it("shows an out-of-credits provider failure verbatim — it is not a missing .env setting", () => {
    const message = "Screening could not run: The api.openai.com account behind this API key has no credits or quota left (429) — add prepaid credits or enable billing on that provider's dashboard, then rerun: {}";
    expect(errorCopy({ class: "config", message })).toBe(message);
  });

  it("shows a provider's rejection of the request verbatim — an unsupported parameter is not a missing .env setting", () => {
    const message =
      "Screening could not run: Model call failed with class \"config\": OpenAI-compatible endpoint returned 400: { \"error\": { \"message\": \"Unsupported parameter: 'max_tokens' is not supported with this model.\" } }";
    expect(errorCopy({ class: "config", message })).toBe(message);
  });

  it("never uses the word 'timeout' for a non-timeout class", () => {
    const classes: Array<"rate_limit" | "upstream_5xx" | "circuit_open" | "parse_error" | "validation_error" | "config"> = [
      "rate_limit",
      "upstream_5xx",
      "circuit_open",
      "parse_error",
      "validation_error",
      "config",
    ];
    for (const cls of classes) {
      expect(errorCopy({ class: cls, message: "raw" }).toLowerCase()).not.toContain("timeout");
    }
  });

  it("falls back to the server's verbatim message for 'unknown' or an absent class", () => {
    expect(errorCopy({ class: "unknown", message: "server said this exact thing" })).toBe("server said this exact thing");
    expect(errorCopy({ message: "no class at all" })).toBe("no class at all");
  });
});

describe("RunStatus", () => {
  it("renders the failed banner as an alert", () => {
    render(<RunStatus status="failed" error={{ class: "timeout", message: "raw" }} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/timed out/i);
  });

  it("renders the partial banner with the quarantine count and a needs-review link", () => {
    render(<RunStatus status="partial" quarantinedCount={3} />);
    expect(screen.getByRole("status")).toHaveTextContent(/3 batches/i);
    expect(screen.getByRole("link", { name: /needs-review/i })).toHaveAttribute("href", "#needs-review-tray");
  });
});

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../App";

describe("App", () => {
  it("updates the drawer header when a matrix cell is clicked", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByText(/select a cell/i)).toBeInTheDocument();

    const evidenceButton = screen.getByRole("button", { name: /Clinical effectiveness by Randomized controlled trial/i });
    await user.click(evidenceButton);

    expect(screen.queryByText(/select a cell/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Clinical effectiveness × Randomized controlled trial/i }),
    ).toBeInTheDocument();
  });

  it("keeps the illustrative-data caveat visible", () => {
    render(<App />);
    expect(screen.getByText(/illustrative data/i)).toBeInTheDocument();
  });
});

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../../App";
import { setMediaWidth } from "../../__tests__/media";

describe("narrow layout", () => {
  it("below 1280px the detail opens as a sheet on selection and Esc returns focus to the cell", async () => {
    setMediaWidth(1100);
    const user = userEvent.setup();
    render(<App />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const cell = screen.getByRole("gridcell", { name: /Clinical effectiveness by Randomized controlled trial/i });
    await user.click(cell);
    expect(screen.getByRole("dialog")).toHaveTextContent(/Clinical effectiveness × Randomized controlled trial/);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("gridcell", { name: /Clinical effectiveness by Randomized controlled trial/i }));
  });

  it("closing returns focus to the cell selected via Nearby evidence, not the original one", async () => {
    setMediaWidth(1100);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("gridcell", { name: /Immunogenicity by Randomized controlled trial/i }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getAllByRole("button", { name: /· (gap|\d+)$/ })[0]!);
    const selected = document.querySelector('[role="gridcell"][aria-selected="true"]');
    expect(selected).not.toHaveAccessibleName(/Immunogenicity by Randomized/i);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(selected);
  });

  it("below 900px the rail is behind a Menu button", async () => {
    setMediaWidth(800);
    const user = userEvent.setup();
    render(<App />);
    expect(screen.queryByRole("navigation", { name: /workspace/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /menu/i }));
    expect(screen.getByRole("navigation", { name: /workspace/i })).toBeInTheDocument();
  });
});

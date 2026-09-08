import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Legend } from "../Legend";

describe("Legend", () => {
  it("names all four cell states explicitly", () => {
    render(<Legend />);
    expect(screen.getByText("Evidence")).toBeInTheDocument();
    expect(screen.getByText("Partial coverage")).toBeInTheDocument();
    expect(screen.getByText("Gap")).toBeInTheDocument();
    expect(screen.getByText("Not scoreable")).toBeInTheDocument();
  });
});

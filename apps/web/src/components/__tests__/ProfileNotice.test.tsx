import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { demoTaxonomy } from "../../__fixtures__/demoRun";
import { ProfileNotice } from "../shell/ProfileNotice";

describe("ProfileNotice", () => {
  it("names the omitted rows and the reason when the subject suppresses some", () => {
    render(<ProfileNotice taxonomy={demoTaxonomy} drug="tamoxifen" subject={{ basis: "no biologic signal for tamoxifen" }} />);
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent(/Immunogenicity/);
    expect(note).toHaveTextContent(/Switch-back/);
    expect(note).toHaveTextContent(/no biologic signal for tamoxifen/);
    expect(note).toHaveTextContent(/biologics profile/);
  });

  it("renders nothing when every row applies, or for a run stored before subjects were recorded", () => {
    const { container, rerender } = render(
      <ProfileNotice taxonomy={demoTaxonomy} drug="ustekinumab" subject={{ modality: "biosimilar", has_substitutable_alternative: true, basis: "b" }} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<ProfileNotice taxonomy={demoTaxonomy} drug="x" subject={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});

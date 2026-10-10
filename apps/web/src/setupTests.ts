import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { installMatchMediaStub, setMediaWidth } from "./__tests__/media";

installMatchMediaStub();

afterEach(() => {
  cleanup();
  setMediaWidth(1440);
});

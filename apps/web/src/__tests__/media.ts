import { vi } from "vitest";

/** Simulated viewport width for the jsdom `matchMedia` stub (default: wide, three panes). */
export let mediaWidth = 1440;

export function setMediaWidth(w: number): void {
  mediaWidth = w;
}

/** jsdom has no matchMedia; this evaluates `(min-width: Npx)` queries against `mediaWidth`. */
export function installMatchMediaStub(): void {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => {
      const min = /min-width:\s*(\d+)px/.exec(query);
      return {
        matches: min ? mediaWidth >= Number(min[1]) : false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    },
  });
}

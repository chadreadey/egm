# UI revamp: verification (2026-10-07)

The browser checks ran in the Claude desktop app's built-in browser against `pnpm --filter @egm/web dev` (demo data, no API). The plan called for the Playwright MCP, but its bridge extension was not connected, so screenshots were reviewed in-session and none are committed here.

## Gate

Command: `pnpm typecheck && pnpm test && pnpm --filter @egm/web build`. It exited 0.

Tests passed per package: 54 (shared), 100 (web), 47 (eval), 281 (pipeline), 56 (api). The web build finished in 1.11s.

## Browser checks

| # | Check | Result | Observed |
|---|---|---|---|
| 1 | 1440×900 shows three panes | PASS | Rail (wordmark, + New run, pipeline), center (header, illustrative-data note, tabs, legend, matrix), and detail empty state "Select a cell to see its evidence." |
| 2 | Click Clinical effectiveness × RCT | PASS | Detail panel fills and the URL becomes `?cell=EFF.RCT` |
| 3 | `]` twice | PASS | Selection moves EFF.RCT → EFF.CLM → PER.RCT; focus follows; URL updates each time |
| 4 | Gap detail | PASS | Shows the GAP tag, Observed / Not observed facets, run-wide search scope with hit counts, the needs-review and quarantine lines, the absence caveat, and nearby-evidence buttons |
| 5 | Deep link `?cell=IMM.CLM&tab=provenance` on load | PASS | The Provenance tab is selected and the detail shows "Immunogenicity × Claims / administrative database" |
| 6 | Tabs (Matrix / Gaps / Provenance) | PASS | Every gap card carries "CANDIDATE GAP · AI-GENERATED · VERIFY BEFORE CITING". Provenance shows the query table and exclusions with reasons |
| 7 | 1100×800: selection opens a sheet | PASS | A right sheet slides over the matrix; Esc closes it; focus returns to the Immunogenicity × Claims cell; the URL `cell` is cleared |
| 8 | 800×900: Menu reveals rail | PASS | The rail is absent until Menu is pressed, then shows as an overlay (no backdrop) |
| 9 | Greyscale (`filter: grayscale(1)`) | PASS | Gap (hatch + outline + "GAP"), partial (dashed inset frame) and evidence (plain fill + count) are distinguishable. The lightest ramp step (1 study) is still separable from empty and not-scoreable cells by its printed count and the "·" dot |
| 10 | Console | PASS (expected) | Only `500` responses from the `/api/runs` and `/api/providers` dev proxy, because no API is running; these are swallowed |

## Visual issues found (sent to final review)

- **Partial cells are cramped at 1440px.** The count plus up to three coverage badges (`ADULT US 1/3 IND`) stack inside the 48px cell and collide with the dashed inset frame. The bottom badge is clipped at narrower column widths. At 1100px the badges wrap onto one line and read better.
- **The legend sits above the matrix.** The spec places it under the matrix. This is cosmetic.
- **The narrow rail overlay has no backdrop or outside-click close** (already deferred from Task 8).

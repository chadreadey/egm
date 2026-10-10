/** Journal tokens are defined in src/styles/tokens.css — do not invent colors elsewhere. */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "var(--egm-paper)", ink: "var(--egm-ink)", "ink-2": "var(--egm-ink-2)", muted: "var(--egm-muted)",
        line: "var(--egm-line)", sel: "var(--egm-sel)",
        "ev-1": "var(--egm-ev-1)", "ev-2": "var(--egm-ev-2)", "ev-3": "var(--egm-ev-3)", "ev-fg": "var(--egm-ev-fg)",
        gap: "var(--egm-gap)", "gap-bg": "var(--egm-gap-bg)", error: "var(--egm-error)", "error-bg": "var(--egm-error-bg)", "error-ink": "var(--egm-error-ink)", ai: "var(--egm-ai)", "ai-ink": "var(--egm-ai-ink)", "ai-line": "var(--egm-ai-line)",
      },
      keyframes: {
        "sheet-in": { from: { transform: "translateX(100%)" }, to: { transform: "translateX(0)" } },
      },
      fontFamily: {
        serif: ["IBM Plex Serif", "Georgia", "serif"],
        sans: ["IBM Plex Sans", "system-ui", "sans-serif"],
        mono: ["IBM Plex Mono", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

/** Design tokens from docs/01-architecture/frontend.md — do not invent colors elsewhere. */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        porcelain: "#F6F8F6", ink: "#16262E", teal: "#0E7C7B",
        amber: "#B96D00", "amber-bg": "#FFF7EA", line: "#DCE4E0",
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

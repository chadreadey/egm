import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://localhost:3001" } },
  // Explicit for clarity — this is also Vite's default. The API serves this directory in
  // production (EGM_WEB_DIST, default apps/web/dist relative to the api package root); see
  // apps/api/src/server.ts and docs/03-engineering/deployment.md.
  build: { outDir: "dist" },
});

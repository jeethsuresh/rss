import { defineConfig } from "vite";
import { version } from "./package.json";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { offlineShell } from "./pwa/plugin";

export default defineConfig({
  define: {
    "import.meta.env.APP_VERSION": JSON.stringify(version),
    "import.meta.env.RELEASE_DATE": JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  plugins: [react(), offlineShell()],
  root: "renderer",
  base: "./",
  resolve: {
    alias: {
      "@shared": path.resolve(__dirname, "../../packages/shared/src"),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: path.resolve(__dirname, "dist-renderer"),
    emptyOutDir: true,
  },
});

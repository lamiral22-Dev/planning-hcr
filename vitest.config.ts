import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  // Comme Next.js : pas besoin d'importer React dans chaque composant.
  esbuild: { jsx: "automatic" },
  test: {
    globals: true,
    environment: "jsdom",
    environmentOptions: {
      jsdom: { url: "http://localhost" },
    },
    setupFiles: ["./vitest.setup.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});

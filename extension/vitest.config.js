import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The panel's own "@/…" imports, for its component tests.
  resolve: { alias: { "@": fileURLToPath(new URL("./panel/src", import.meta.url)) } },
  test: {
    environment: "node", // each test builds its own happy-dom Document from a fixture
    include: ["test/**/*.spec.js"],
  },
});

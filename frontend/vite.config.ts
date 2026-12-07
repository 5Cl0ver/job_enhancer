import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";

// Vite config for the Job Enhancer SPA.
// - react(): JSX + Fast Refresh (hot reload)
// - tsconfigPaths(): makes the "@/*" import alias from tsconfig.json work
// Tailwind v4 is applied automatically via postcss.config.mjs.
// - __APP_VERSION__: the deployed commit (Vercel sets VERCEL_GIT_COMMIT_SHA),
//   7 characters, or "dev" locally. Bug reports carry it (spec 032).
const appVersion =
  (process.env.VERCEL_GIT_COMMIT_SHA ?? "").trim().slice(0, 7) || "dev";

// - __BUILD_ID__: different for every build. The build also writes
//   /version.json with it, so an open tab can see the app was updated
//   (components/layout/AppUpdateBar).
const buildId = `${appVersion}-${Date.now().toString(36)}`;

function versionFile(): Plugin {
  return {
    name: "version-file",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify({ id: buildId }),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tsconfigPaths(), versionFile()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __BUILD_ID__: JSON.stringify(buildId),
  },
  server: {
    port: 5173,
    open: true, // open the browser automatically on `npm run dev`
  },
});

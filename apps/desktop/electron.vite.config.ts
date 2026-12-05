import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";

const DEV_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self' ws://localhost:* http://localhost:*; object-src 'none'; base-uri 'none'; form-action 'none';";

function devCspPlugin() {
  return {
    name: "intheloop-dev-csp",
    apply: "serve" as const,
    transformIndexHtml(html: string): string {
      return html.replace(
        /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")[^"]*(")/i,
        `$1${DEV_CSP}$2`,
      );
    },
  };
}

export default defineConfig({
  main: {
    define: {
      "import.meta.main": "false",
    },
    plugins: [externalizeDepsPlugin({ exclude: ["@intheloop/core"] })],
  },
  preload: {
    define: {
      "import.meta.main": "false",
    },
    plugins: [externalizeDepsPlugin({ exclude: ["@intheloop/core"] })],
    build: {
      rollupOptions: {
        output: {
          format: "cjs",
          entryFileNames: "index.cjs",
        },
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        "@renderer": resolve("src/renderer/src"),
      },
    },
    plugins: [react(), devCspPlugin()],
  },
});

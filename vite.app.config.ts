import { defineConfig } from "vite";

// The phone app as an installable web app on GitHub Pages (docs/app → /kiwi/app/).
export default defineConfig({
  root: "app",
  base: "/kiwi/app/",
  clearScreen: false,
  server: { port: 1430, fs: { allow: [".."] } },
  build: { outDir: "../docs/app", emptyOutDir: true, target: "es2021", sourcemap: false },
});

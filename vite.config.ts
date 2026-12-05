import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed port and must not be hidden behind Vite's screen clearing.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2021",
    minify: "esbuild",
    sourcemap: false,
    // The desktop app, and the phone holder page Kiwiti serves over Wi-Fi.
    rollupOptions: { input: { main: "index.html", phone: "phone.html" } },
  },
});

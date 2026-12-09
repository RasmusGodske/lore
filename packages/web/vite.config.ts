import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";

// In development the API is the compose stack on 8480; in production the server serves these files itself, same origin.
const api = process.env.LORE_DEV_API ?? "http://localhost:8480";
// The pages of the app (/signin, /setup, /connect, /k, /my, /manage) are served by vite itself; everything else is the API.
const proxied = ["/auth", "/setup/status", "/setup/code", "/oauth", "/me", "/knowledge-bases", "/sessions", "/admin", "/tokens", "/mcp", "/guide", "/health", "/.well-known"];

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { proxy: Object.fromEntries(proxied.map((p) => [p, { target: api, changeOrigin: false }])) },
  build: { outDir: "dist", sourcemap: false },
});

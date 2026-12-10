import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Saat pengembangan, permintaan /api dan /health diteruskan ke backend FastAPI (uvicorn di port 8000),
// sehingga frontend & API berada di satu origin (tanpa CORS) seperti di produksi.
const API_TARGET = process.env.VITE_API_PROXY ?? "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": "/src" } },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: API_TARGET, changeOrigin: false },
      "/health": { target: API_TARGET, changeOrigin: false },
    },
  },
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 900 },
  test: { environment: "jsdom", setupFiles: ["./src/test/setup.ts"], include: ["src/**/*.test.{ts,tsx}"] },
});

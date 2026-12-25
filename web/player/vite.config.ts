import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Served by the .NET API at / in production (see ../../Dockerfile).
// In development, /api is proxied to the API on port 5080 (dotnet run).
export default defineConfig({
  base: "/",
  plugins: [react()],
  server: { port: 5174, proxy: { "/api": "http://localhost:5080" } },
  build: { outDir: "dist", emptyOutDir: true },
});

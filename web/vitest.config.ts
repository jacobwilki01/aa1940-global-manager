import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: { include: ["shared/test/**/*.test.ts", "e2e/**/*.test.tsx"], environment: "node", testTimeout: 30000, hookTimeout: 180000,
    // The end-to-end test points the apps at the API it starts on this port.
    env: { VITE_API_BASE: "http://127.0.0.1:5099" } },
});

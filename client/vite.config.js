import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const portFile = path.join(__dirname, "..", "formbridge-dev-port.txt");

/**
 * @param {string} command
 * @returns {Promise<number>}
 */
async function resolveApiPort(command) {
  if (command !== "serve") return 3001;
  const fromEnv = parseInt(process.env.VITE_API_PORT || "", 10);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;

  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    try {
      if (fs.existsSync(portFile)) {
        const n = parseInt(fs.readFileSync(portFile, "utf8").trim(), 10);
        if (Number.isFinite(n) && n > 0) return n;
      }
    } catch {
      /* ignore */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  console.warn("[vite] formbridge-dev-port.txt not found in time; proxying /api to http://127.0.0.1:3001");
  return 3001;
}

export default defineConfig(async ({ command }) => {
  const apiPort = await resolveApiPort(command);
  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: `http://127.0.0.1:${apiPort}`,
          changeOrigin: true,
        },
      },
    },
  };
});

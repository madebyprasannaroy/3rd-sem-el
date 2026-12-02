// Playwright config: runs the end-to-end journey in tests/e2e against a running dev server.
import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
const chrome=process.env.E2E_BROWSER_PATH??(process.platform==="win32"&&existsSync("C:/Program Files/Google/Chrome/Application/chrome.exe")?"C:/Program Files/Google/Chrome/Application/chrome.exe":undefined);
export default defineConfig({
  testDir: "tests/e2e",
  use: { serviceWorkers:"block", launchOptions:{executablePath:chrome}, baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000" },
});

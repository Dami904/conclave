// Browser tests against the built app (pnpm build first). In CI, Playwright's Chromium;
// locally, E2E_CHANNEL=chrome uses the installed Chrome instead of downloading one.
import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "e2e",
	timeout: 90_000,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? [["github"], ["list"]] : "list",
	use: { baseURL: "http://127.0.0.1:4173", trace: "retain-on-failure", ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}) },
	webServer: {
		command: "pnpm exec vite build --config vite.e2e.config.ts && node dist-e2e/server.js",
		url: "http://127.0.0.1:4173/health",
		reuseExistingServer: false,
		timeout: 120_000,
	},
});

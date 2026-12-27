// Bundles the browser tests' server (e2e/server.ts) for Node.
import { defineConfig } from "vite";

export default defineConfig({
	build: {
		ssr: "e2e/server.ts",
		outDir: "dist-e2e",
		target: "node24",
		emptyOutDir: true,
		rolldownOptions: { output: { entryFileNames: "server.js" } },
	},
});

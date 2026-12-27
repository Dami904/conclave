// Bundles the hosted server (src/server/main.ts) for Node: `pnpm build:server`.
// Dependencies stay in node_modules; only our TypeScript is compiled.
import { defineConfig } from "vite";

export default defineConfig({
	build: {
		ssr: "src/server/main.ts",
		outDir: "dist-server",
		target: "node24",
		emptyOutDir: true,
		rolldownOptions: { output: { entryFileNames: "main.js" } },
	},
});

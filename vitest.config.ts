import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["test/**/*.test.ts", "packages/*/test/**/*.test.ts"],
		globalSetup: ["test/global-setup.ts"],
		// Real Groth16 proofs: several tests make 2-3 of them, and test files run in
		// parallel, so one test takes 40-75 s on a laptop and more on a CI runner.
		testTimeout: 180_000,
	},
});

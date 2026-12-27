import { defineConfig } from "vitest/config";

// Live scripts: talk to Stellar testnet with the CLI's funded identities.
// Never part of `pnpm test`.
export default defineConfig({
	test: { include: ["live/**/*.live.ts"], testTimeout: 900_000, fileParallelism: false },
});

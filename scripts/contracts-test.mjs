// Runs a cargo command in contracts/ with the verifier key it needs at build time
// (circom-groth16-verifier/build.rs reads VERIFIER_VK_JSON). The key is the public
// verification key from `pnpm circuits:keys:dev`.
//   node scripts/contracts-test.mjs            -> cargo test
//   node scripts/contracts-test.mjs clippy --all-targets -- -D warnings
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const vk = resolve("build/keys/group_tx_2_2_vk.json");
if (!existsSync(vk)) {
	console.error(`missing ${vk}: run pnpm circuits:build && pnpm circuits:keys:dev`);
	process.exit(1);
}
const args = process.argv.slice(2);
// CI: enforce contracts/Cargo.lock.
if (process.env.CARGO_LOCKED === "1") args.length ? args.splice(1, 0, "--locked") : args.push("test", "--locked");
execFileSync("cargo", args.length ? args : ["test"], { cwd: "contracts", stdio: "inherit", env: { ...process.env, VERIFIER_VK_JSON: vk } });

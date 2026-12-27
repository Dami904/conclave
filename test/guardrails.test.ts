// The repo guardrails must fail on each rule they enforce (scripts/guardrails.mjs).
// Each case runs the script in a throwaway git repo holding one violation.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = resolve("scripts/guardrails.mjs");

function run(files: Record<string, string>) {
	const dir = mkdtempSync(join(tmpdir(), "conclave-guard-"));
	spawnSync("git", ["init", "-q"], { cwd: dir });
	for (const [name, body] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, name)), { recursive: true });
		writeFileSync(join(dir, name), body);
	}
	const r = spawnSync("node", [SCRIPT], { cwd: dir, encoding: "utf8" });
	return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

// Built at run time so this file itself never holds what the guardrails forbid.
const fakeSecret = `S${"A".repeat(55)}`;
const SECRET_VAR = ["RELAYER", "SECRET"].join("_");
const MAINNET_PASSPHRASE = ["Public Global Stellar Network", "September 2015"].join(" ; ");
const PUBLIC_NETWORK = ["Networks", "PUBLIC"].join(".");
const MAINNET_FLAG = ["--network", "mainnet"].join(" ");

describe("repo guardrails", () => {
	it("pass on a clean tree", () => {
		expect(run({ "src/a.ts": "export const network = 'testnet';\n" }).code).toBe(0);
	});

	it.each([
		["a proving key", { "build.zkey": "x" }, "would be committed"],
		["a .env file", { ".env": "X=1" }, "would be committed"],
		["a Stellar CLI identity", { ".stellar/identity/a.toml": "x" }, "would be committed"],
		["the relayer secret read outside the server", { "src/x.ts": `const { ${SECRET_VAR} } = process.env;` }, SECRET_VAR],
		["a secret-key-shaped string", { "src/k.ts": `const k = "${fakeSecret}";` }, "secret key"],
		["the mainnet passphrase", { "src/n.ts": `const p = '${MAINNET_PASSPHRASE}';` }, "mainnet"],
		["the public network constant", { "src/n.ts": `use(${PUBLIC_NETWORK});` }, "mainnet"],
		["a mainnet network flag in a script", { "s.sh": `stellar contract deploy ${MAINNET_FLAG}` }, "mainnet"],
		["a secret-key-shaped string in a React file", { "web/components/K.tsx": `const k = "${fakeSecret}";` }, "secret key"],
		["raw HTML from React", { "web/components/H.tsx": `export const H = (p: { h: string }) => <div ${["dangerously", "SetInnerHTML"].join("")}={{ __html: p.h }} />;\n` }, "raw HTML"],
		["raw HTML assigned in a script", { "src/core/h.ts": `export const h = (e: Element, t: string) => { e.${["inner", "HTML"].join("")} = t; };\n` }, "raw HTML"],
		["an inline style in a React file (the CSP blocks it)", { "web/components/X.tsx": "export const X = () => <p style={{ color: 'red' }} />;\n" }, "inline style"],
	])("fail on %s", (_name, files, message) => {
		const r = run(files as Record<string, string>);
		expect(r.code).toBe(1);
		expect(r.out).toContain(message);
	});

	it("let docs name the relayer secret, and the server read it", () => {
		expect(run({ "docs/DEPLOY.md": `Set ${SECRET_VAR} on the host.`, "src/server/main.ts": `process.env.${SECRET_VAR}` }).code).toBe(0);
	});

	it("honour .gitignore (ignored key files are fine)", () => {
		expect(run({ ".gitignore": "*.zkey\n", "k.zkey": "x" }).code).toBe(0);
	});
});

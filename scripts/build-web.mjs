// Builds the browser app (web/, Next.js static export) into dist/, which the
// server (src/server) serves. Next.js puts small inline scripts in its pages;
// the server's CSP allows only scripts from this site, so each inline script's
// sha256 is recorded in dist/csp-hashes.json and the server allows exactly those.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appDigest, fileHashes } from "./build-manifest.mjs";
import { writeVercelOutput } from "./vercel-output.mjs";

const out = join("web", "out");
const dist = "dist";
const nextBin = join("node_modules", "next", "dist", "bin", "next");

rmSync(out, { recursive: true, force: true });
execFileSync(process.execPath, [nextBin, "build", "web"], { stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
if (!existsSync(join(out, "index.html"))) throw new Error("next build did not produce web/out/index.html");

const htmlFiles = [];
const walk = (dir) => {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) walk(p);
		else if (p.endsWith(".html")) htmlFiles.push(p);
	}
};
walk(out);

const hashes = new Set();
for (const file of htmlFiles) {
	const html = readFileSync(file, "utf8");
	// Inline scripts only (no src attribute). Their exact text is what the browser hashes.
	for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
		if (m[1] === "") continue;
		hashes.add(`'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`);
	}
	// The CSP allows styles from this site only; `next dev` has no CSP, so this would only break in production.
	if (/<style[\s>]/.test(html) || /\sstyle="/.test(html)) throw new Error(`inline styles in ${file}: CSP style-src 'self' blocks them`);
}
// Worker chunks: a worker's CSP comes from its own response, so the server must not
// let browsers cache them for good (a later header change would never reach them).
const workers = [];
const chunks = join(out, "_next", "static", "chunks");
const walkJs = (dir) => {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) walkJs(p);
		// Turbopack starts each worker from a `turbopack-worker-*.js` entry, which then loads
		// the worker's chunks under the entry's CSP.
		else if (/^turbopack-worker-.*\.js$/.test(name)) workers.push(`/${p.slice(out.length + 1).replaceAll("\\", "/")}`);
	}
};
if (existsSync(chunks)) walkJs(chunks);
if (!workers.length) throw new Error("no worker entry (turbopack-worker-*.js) found in the build");
writeFileSync(join(out, "csp-hashes.json"), JSON.stringify({ script: [...hashes].sort(), workers: workers.sort() }, null, "\t"));

rmSync(dist, { recursive: true, force: true });
cpSync(out, dist, { recursive: true });

// The only build outputs the browser may fetch: circuits and the proving key. Never .ptau or other keys.
const ARTIFACTS = {
	"group_tx_2_2.wasm": "build/circuits/group_tx_2_2_js/group_tx_2_2.wasm",
	"group_tx_2_2.zkey": "build/keys/group_tx_2_2.zkey",
	"note_helpers_20.wasm": "build/circuits/note_helpers_20_js/note_helpers_20.wasm",
	"hash_helpers.wasm": "build/circuits/hash_helpers_js/hash_helpers.wasm",
};
// On Vercel (VERCEL=1) the circuit files are not in the repo (the proving key is never committed):
// the backend serves them, and the Vercel routes forward /artifacts/ to it (scripts/vercel-output.mjs).
const onVercel = process.env.VERCEL === "1";
if (!onVercel) {
	mkdirSync(join(dist, "artifacts"), { recursive: true });
	for (const [name, file] of Object.entries(ARTIFACTS)) {
		if (!existsSync(file)) throw new Error(`missing ${file}: run pnpm circuits:build and the proving key setup first`);
		copyFileSync(file, join(dist, "artifacts", name));
	}
}
// The fingerprint, last, over everything served; the digest covers the app's own files (build-manifest.mjs).
const files = fileHashes(dist);
const digest = appDigest(files);
writeFileSync(join(dist, "build.json"), JSON.stringify({ digest, files }, null, "\t"));
console.log(`web: build ${digest.slice(0, 16)}`);
if (onVercel) {
	const { rpcUrl } = JSON.parse(readFileSync("deployments/testnet.json", "utf8"));
	const out = writeVercelOutput({ dist, backend: process.env.CONCLAVE_BACKEND_URL, rpcOrigin: new URL(rpcUrl).origin, scripts: [...hashes].sort(), workers: workers.sort(), proxySecret: process.env.PROXY_SECRET });
	console.log(`web: Vercel output → ${out}/, backend paths forwarded to ${process.env.CONCLAVE_BACKEND_URL}`);
}
console.log(`web: ${htmlFiles.length} page(s), ${hashes.size} inline script hash(es), ${workers.length} worker chunk(s) → ${dist}/`);

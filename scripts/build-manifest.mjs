// The build's fingerprint: the sha256 of every file the site serves, and one digest over the
// app's own files. Written to dist/build.json by build-web.mjs; scripts/check-site.mjs compares
// a running site with a build made from the source, circuit files included, one by one. The
// digest leaves out /artifacts/ (circuits), so a front end whose circuit files come from the
// backend (the Vercel build) has the same digest as a full build. The proving key is left out
// of everything: it belongs to the deployment, and its hash is in deployments/testnet.json.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// csp-hashes.json is not served: the server turns it into the CSP header.
const SKIP = new Set(["build.json", "csp-hashes.json", "artifacts/group_tx_2_2.zkey"]);

/** Every served file under `dir`, as "/path" → sha256 hex, sorted by path. */
export function fileHashes(dir) {
	const out = {};
	const walk = (d) => {
		for (const name of readdirSync(d).sort()) {
			const p = join(d, name);
			const rel = p.slice(dir.length + 1).replaceAll("\\", "/");
			if (statSync(p).isDirectory()) walk(p);
			else if (!SKIP.has(rel)) out[`/${rel}`] = createHash("sha256").update(readFileSync(p)).digest("hex");
		}
	};
	walk(dir);
	return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** One digest over the whole list: what the footer shows. */
export function digestOf(files) {
	const lines = Object.entries(files).map(([p, h]) => `${h}  ${p}\n`);
	return createHash("sha256").update(lines.join("")).digest("hex");
}

/** The fingerprint shown on the site: the digest over the app's own files, without /artifacts/. */
export function appDigest(files) {
	return digestOf(Object.fromEntries(Object.entries(files).filter(([p]) => !p.startsWith("/artifacts/"))));
}

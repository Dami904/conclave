// Compares a running Conclave site with a build made here from the source:
//   pnpm build && node scripts/check-site.mjs https://<the site>
// Build on Linux (WSL or Docker on Windows): Linux builds are reproducible, Windows builds differ.
// Fetches every file in this build's dist/build.json from the site and reports any that
// differ. A match means the site served the code you built, at the moment you checked.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { appDigest, fileHashes } from "./build-manifest.mjs";

const site = process.argv[2];
if (!site || !/^https?:\/\//.test(site)) throw new Error("usage: node scripts/check-site.mjs <site url>");
const local = fileHashes("dist");
const mine = JSON.parse(readFileSync("dist/build.json", "utf8"));
if (mine.digest !== appDigest(local)) throw new Error("dist/ changed since it was built: run pnpm build again");

let bad = 0;
for (const [path, hash] of Object.entries(local)) {
	const r = await fetch(new URL(path, site));
	const got = r.ok ? createHash("sha256").update(Buffer.from(await r.arrayBuffer())).digest("hex") : `HTTP ${r.status}`;
	if (got !== hash) {
		bad++;
		console.log(`differs: ${path} (${got.slice(0, 16)}, built ${hash.slice(0, 16)})`);
	}
}
const theirs = await fetch(new URL("/build.json", site)).then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined);
console.log(`build ${mine.digest.slice(0, 16)}: ${Object.keys(local).length} files, ${bad} differ; the site says ${theirs?.digest?.slice(0, 16) ?? "nothing"}`);
process.exit(bad ? 1 : 0);

// The build fingerprint: every served file is listed (except the deployment's proving key), any
// change to any file changes its hash, and the shown digest covers the app's own files.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { appDigest, digestOf, fileHashes } from "../scripts/build-manifest.mjs";

function site(files: Record<string, string>) {
	const dir = mkdtempSync(join(tmpdir(), "conclave-manifest-"));
	for (const [p, text] of Object.entries(files)) {
		mkdirSync(join(dir, p, ".."), { recursive: true });
		writeFileSync(join(dir, p), text);
	}
	return dir;
}

describe("build fingerprint", () => {
	it("covers every file but the proving key and itself, and changes with any byte", () => {
		const a = fileHashes(site({ "index.html": "<p>hi</p>", "_next/x.js": "1", "artifacts/group_tx_2_2.zkey": "key", "build.json": "{}" }));
		expect(Object.keys(a)).toEqual(["/_next/x.js", "/index.html"]);
		const b = fileHashes(site({ "index.html": "<p>hi</p>", "_next/x.js": "2" }));
		expect(digestOf(a)).not.toBe(digestOf(b));
		expect(digestOf(a)).toBe(digestOf(fileHashes(site({ "_next/x.js": "1", "index.html": "<p>hi</p>", "artifacts/group_tx_2_2.zkey": "other key" }))));
	});

	it("fingerprints the app's own files only, so a build whose circuit files come from the backend matches a full build", () => {
		const full = fileHashes(site({ "index.html": "<p>hi</p>", "_next/x.js": "1", "artifacts/group_tx_2_2.wasm": "circuit" }));
		const front = fileHashes(site({ "index.html": "<p>hi</p>", "_next/x.js": "1" }));
		expect(appDigest(full)).toBe(appDigest(front));
		expect(appDigest(full)).toBe(digestOf(front));
		// Any change to an app file still changes it.
		expect(appDigest(fileHashes(site({ "index.html": "<p>hi!</p>", "_next/x.js": "1" })))).not.toBe(appDigest(front));
	});
});

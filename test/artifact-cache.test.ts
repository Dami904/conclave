// The prover's circuit files: downloaded once, kept under the deployed key's hash, and a
// cached copy that no longer matches is thrown away.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { type ArtifactDeps, type CacheLike, loadArtifacts } from "../web/lib/artifactCache";

const files = { "/a.wasm": new Uint8Array([1, 2, 3]), "/a.zkey": new Uint8Array([9, 9, 9, 9]) } as Record<string, Uint8Array>;
const paths = { wasm: "/a.wasm", zkey: "/a.zkey" };
const hash = (b: Uint8Array) => bytesToHex(sha256(b));
const want = { zkey: hash(files["/a.zkey"]!), wasm: hash(files["/a.wasm"]!) };

function deps(cache?: Map<string, Uint8Array>) {
	const fetched: string[] = [];
	const logs: string[] = [];
	const c: CacheLike | undefined = cache && {
		match: async (u) => (cache.has(u) ? { arrayBuffer: async () => cache.get(u)!.slice().buffer } : undefined),
		put: async (u, r) => void cache.set(u, new Uint8Array(await r.arrayBuffer())),
		delete: async (u) => cache.delete(u),
	};
	const d: ArtifactDeps = {
		fetchFn: async (u) => {
			fetched.push(u);
			return new Response(files[u]!.slice());
		},
		cache: c,
		sha256: async (b) => hash(b),
		log: (m) => void logs.push(m),
	};
	return { d, fetched, logs };
}

describe("circuit file cache", () => {
	it("downloads once, then serves from the cache", async () => {
		const store = new Map<string, Uint8Array>();
		const first = deps(store);
		const a = await loadArtifacts(first.d, paths, want);
		expect([a.from, first.fetched.length]).toEqual(["network", 2]);
		const second = deps(store);
		const b = await loadArtifacts(second.d, paths, want);
		expect([b.from, second.fetched.length, [...b.zkey]]).toEqual(["cache", 0, [9, 9, 9, 9]]);
	});

	it("a damaged cached key is dropped and downloaded again", async () => {
		const store = new Map<string, Uint8Array>();
		await loadArtifacts(deps(store).d, paths, want);
		const k = [...store.keys()].find((x) => x.startsWith("/a.zkey"))!;
		store.set(k, new Uint8Array([6, 6]));
		const again = deps(store);
		const r = await loadArtifacts(again.d, paths, want);
		expect([r.from, [...r.zkey], again.logs.some((l) => /did not match/.test(l))]).toEqual(["network", [9, 9, 9, 9], true]);
	});

	it("a key that is not the deployed one is used but not kept", async () => {
		const store = new Map<string, Uint8Array>();
		const x = deps(store);
		const r = await loadArtifacts(x.d, paths, { zkey: "00".repeat(32), wasm: want.wasm });
		expect([r.from, store.size, x.logs.some((l) => /not the deployed one/.test(l))]).toEqual(["network", 0, true]);
	});

	it("a production build refuses files that are not the deployed ones, the circuit included", async () => {
		await expect(loadArtifacts(deps().d, paths, { zkey: "00".repeat(32), wasm: want.wasm }, { strict: true })).rejects.toThrow(/proving key is not the deployed one/);
		await expect(loadArtifacts(deps().d, paths, { zkey: want.zkey, wasm: "00".repeat(32) }, { strict: true })).rejects.toThrow(/circuit is not the deployed one/);
		expect((await loadArtifacts(deps().d, paths, want, { strict: true })).from).toBe("network");
	});

	it("a cached circuit that was changed is dropped too", async () => {
		const store = new Map<string, Uint8Array>();
		await loadArtifacts(deps(store).d, paths, want);
		const k = [...store.keys()].find((x) => x.startsWith("/a.wasm"))!;
		store.set(k, new Uint8Array([6]));
		const r = await loadArtifacts(deps(store).d, paths, want);
		expect([r.from, [...r.wasm]]).toEqual(["network", [1, 2, 3]]);
	});

	it("works without Cache Storage", async () => {
		const x = deps();
		expect((await loadArtifacts(x.d, paths, want)).from).toBe("network");
	});
});

// The prover's circuit files: downloaded once, kept under the deployed key's hash, and a
// cached copy that no longer matches is thrown away.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { type ArtifactDeps, type CacheLike, checkHelper, loadArtifacts, loadHelper, retryOnFailure } from "../web/lib/artifactCache";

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

// The helper circuits (note commitments, hashes) come from the same backend as the proving key,
// which may not be the host that served the page: they are checked against the deployment record.
describe("helper circuits", () => {
	const bytes = new Uint8Array([4, 5, 6]);
	const sha = async (b: Uint8Array) => hash(b);

	it("passes the recorded file through", async () => {
		const logs: string[] = [];
		expect(await checkHelper("hash_helpers", bytes, hash(bytes), { sha256: sha, log: (m) => void logs.push(m) }, { strict: true })).toBe(bytes);
		expect(logs).toEqual([]);
	});

	it("refuses any other file in a production build, logging what it got", async () => {
		const logs: string[] = [];
		const details: unknown[] = [];
		const log = (m: string, d?: unknown) => {
			logs.push(m);
			details.push(d);
		};
		await expect(checkHelper("hash_helpers", new Uint8Array([7]), hash(bytes), { sha256: sha, log }, { strict: true })).rejects.toThrow(
			/hash_helpers circuit is not the deployed one/,
		);
		expect(logs.join()).toMatch(/hash_helpers/);
		expect(details).toEqual([{ expected: hash(bytes), got: hash(new Uint8Array([7])) }]);
	});

	it("lets a development build go on with a local file, and says so", async () => {
		const logs: string[] = [];
		const other = new Uint8Array([7]);
		expect(await checkHelper("hash_helpers", other, hash(bytes), { sha256: sha, log: (m) => void logs.push(m) }, { strict: false })).toBe(other);
		expect(logs.join()).toMatch(/hash_helpers/);
	});

	it("checks nothing when the record has no hash for it (older records)", async () => {
		expect(await checkHelper("hash_helpers", bytes, undefined, { sha256: sha, log: () => {} }, { strict: true })).toBe(bytes);
	});
});

describe("loading a helper circuit", () => {
	const real = new Uint8Array([4, 5, 6]);
	const record = { hash_helpers: hash(real), note_helpers_20: hash(new Uint8Array([8])) };
	const helperDeps = (served: Uint8Array, status = 200) => {
		const fetched: string[] = [];
		return {
			fetched,
			d: {
				fetchFn: async (u: string) => {
					fetched.push(u);
					return new Response(status === 200 ? served.slice() : null, { status });
				},
				sha256: async (b: Uint8Array) => hash(b),
				log: () => {},
			},
		};
	};

	it("fetches the named file and checks it against that name's recorded hash", async () => {
		const { d, fetched } = helperDeps(real);
		expect(await loadHelper("hash_helpers", d, record, { strict: true })).toEqual(real);
		expect(fetched).toEqual(["/artifacts/hash_helpers.wasm"]);
		// The same bytes under another name do not pass: each name has its own hash.
		await expect(loadHelper("note_helpers_20", d, record, { strict: true })).rejects.toThrow(/note_helpers_20 circuit is not the deployed one/);
	});

	it("refuses altered bytes in a production build", async () => {
		await expect(loadHelper("hash_helpers", helperDeps(new Uint8Array([9])).d, record, { strict: true })).rejects.toThrow(/not the deployed one/);
	});

	it("refuses a helper the record leaves out, when the record lists helpers at all", async () => {
		await expect(loadHelper("note_helpers_32", helperDeps(real).d, record, { strict: true })).rejects.toThrow(/no recorded hash for note_helpers_32/);
		// An older record with no helper hashes is not checked.
		expect(await loadHelper("note_helpers_32", helperDeps(real).d, undefined, { strict: true })).toEqual(real);
	});

	it("reports a failed download", async () => {
		await expect(loadHelper("hash_helpers", helperDeps(real, 502).d, record, { strict: true })).rejects.toThrow(/could not load \/artifacts\/hash_helpers\.wasm \(HTTP 502\)/);
	});
});

describe("retryOnFailure", () => {
	it("keeps a result, but forgets a failure so the next call tries again", async () => {
		let calls = 0;
		const get = retryOnFailure(async () => {
			calls++;
			if (calls === 1) throw new Error("network blip");
			return "hasher";
		});
		await expect(get()).rejects.toThrow("network blip");
		expect(await get()).toBe("hasher");
		expect(await get()).toBe("hasher");
		expect(calls).toBe(2);
	});

	it("shares one attempt between callers that arrive while it runs", async () => {
		let calls = 0;
		const get = retryOnFailure(async () => ++calls);
		expect(await Promise.all([get(), get()])).toEqual([1, 1]);
	});
});

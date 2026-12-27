// The prover's circuit files (13.5 MB proving key, circuit wasm), loaded once and kept:
// in memory for the worker's life, and in Cache Storage across visits, under a name tied
// to the deployed proving key's sha256 so a new deployment never uses old files.
//
// A cached key is used only if its sha256 still matches the deployment record. A freshly
// downloaded key that does not match (a local development key) is used but not kept.

export interface CacheLike {
	match(url: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | undefined>;
	put(url: string, res: Response): Promise<void>;
	delete(url: string): Promise<boolean>;
}
export interface ArtifactDeps {
	fetchFn: (url: string) => Promise<Response>;
	/** undefined where Cache Storage is unavailable (private windows, some browsers). */
	cache?: CacheLike;
	sha256: (b: Uint8Array) => Promise<string>;
	log: (msg: string, detail?: unknown) => void;
}
export interface Artifacts {
	wasm: Uint8Array;
	zkey: Uint8Array;
	/** Where each came from, for the timing log. */
	from: "cache" | "network";
	seconds: number;
}

const key = (path: string, sha: string) => `${path}?key=${sha}`;

async function download(deps: Pick<ArtifactDeps, "fetchFn">, path: string): Promise<Uint8Array> {
	const r = await deps.fetchFn(path);
	if (!r.ok) throw new Error(`could not load ${path} (HTTP ${r.status})`);
	return new Uint8Array(await r.arrayBuffer());
}

/** What the deployment record says the files must hash to (wasm: recorded since 2026-12-24). */
export interface Expected {
	zkey: string;
	wasm?: string;
}

export async function loadArtifacts(deps: ArtifactDeps, paths: { wasm: string; zkey: string }, want: Expected, opts: { strict?: boolean } = {}): Promise<Artifacts> {
	const t = performance.now();
	const done = (wasm: Uint8Array, zkey: Uint8Array, from: Artifacts["from"]) => ({ wasm, zkey, from, seconds: (performance.now() - t) / 1000 });
	const matches = async (wasm: Uint8Array, zkey: Uint8Array) => ({
		zkey: (await deps.sha256(zkey)) === want.zkey,
		wasm: !want.wasm || (await deps.sha256(wasm)) === want.wasm,
	});
	const names = [key(paths.wasm, want.zkey), key(paths.zkey, want.zkey)] as const;
	if (deps.cache) {
		try {
			const [w, z] = await Promise.all(names.map((n) => deps.cache!.match(n)));
			if (w && z) {
				const [wasm, zkey] = [new Uint8Array(await w.arrayBuffer()), new Uint8Array(await z.arrayBuffer())];
				const ok = await matches(wasm, zkey);
				if (ok.zkey && ok.wasm) return done(wasm, zkey, "cache");
				deps.log("cached circuit files did not match the deployment; downloading again");
				await Promise.all(names.map((n) => deps.cache!.delete(n)));
			}
		} catch (e) {
			deps.log("reading the circuit cache failed; downloading", e);
		}
	}
	const [wasm, zkey] = await Promise.all([download(deps, paths.wasm), download(deps, paths.zkey)]);
	const ok = await matches(wasm, zkey);
	if (!ok.zkey || !ok.wasm) {
		// Proofs from these files would be refused by the pool. A production build stops here with a
		// clear reason; a development build (a local key) goes on, and keeps nothing.
		const what = !ok.zkey ? "the proving key is not the deployed one" : "the circuit is not the deployed one";
		if (opts.strict) throw new Error(`${what.replace(/^the/, "The")}: this site is serving files the pool would refuse. Payments cannot be sent from it.`);
		deps.log(`${what} (a local development key?); not keeping it`, { expected: want });
	} else if (deps.cache) {
		try {
			await deps.cache.put(names[0], new Response(wasm.slice()));
			await deps.cache.put(names[1], new Response(zkey.slice()));
		} catch (e) {
			deps.log("keeping the circuit files failed (storage full?); they will be downloaded next time", e);
		}
	}
	return done(wasm, zkey, "network");
}

/**
 * A helper circuit (note commitments, hashes), checked against the deployment record like the
 * prover's files: they come from the backend, which need not be the host that served the page.
 * A production build refuses a file that does not match; a development build goes on and says so.
 */
export async function checkHelper(
	name: string,
	bytes: Uint8Array,
	want: string | undefined,
	deps: Pick<ArtifactDeps, "sha256" | "log">,
	opts: { strict?: boolean } = {},
): Promise<Uint8Array> {
	if (!want) return bytes;
	const got = await deps.sha256(bytes);
	if (got === want) return bytes;
	deps.log(`the ${name} circuit is not the deployed one${opts.strict ? "" : " (a local build?)"}`, { expected: want, got });
	if (opts.strict) throw new Error(`The ${name} circuit is not the deployed one: this site is serving files the pool would refuse. Payments cannot be sent from it.`);
	return bytes;
}

/**
 * Downloads a helper circuit and checks it. `record` is the deployment's helperWasmSha256: when it
 * exists, a production build also refuses a helper it does not list (a renamed file, other levels).
 */
export async function loadHelper(
	name: string,
	deps: Pick<ArtifactDeps, "fetchFn" | "sha256" | "log">,
	record: Record<string, string> | undefined,
	opts: { strict?: boolean } = {},
): Promise<Uint8Array> {
	const want = record?.[name];
	if (record && !want && opts.strict) throw new Error(`The deployment record has no recorded hash for ${name}: payments cannot be sent from this build.`);
	return checkHelper(name, await download(deps, `/artifacts/${name}.wasm`), want, deps, opts);
}

/** One shared attempt at a time; a result is kept, a failure is forgotten so the next call tries again. */
export function retryOnFailure<T>(make: () => Promise<T>): () => Promise<T> {
	let p: Promise<T> | undefined;
	return () => {
		p ??= make().catch((e) => {
			p = undefined;
			throw e;
		});
		return p;
	};
}

// One tab per wallet signs: the lock is let go when the page closes the wallet,
// so returning to it (or another tab taking over) works.
import { describe, expect, it } from "vitest";
import { holdSigningLock } from "../web/lib/signingLock";

/** A Web Locks stand-in: exclusive locks, ifAvailable, a queue, and abort signals. */
function fakeLocks() {
	const held = new Set<string>();
	const queue: { name: string; grant: () => void; signal?: AbortSignal }[] = [];
	const run = (name: string, cb: (l: unknown) => unknown) => {
		held.add(name);
		return Promise.resolve(cb({ name })).finally(() => {
			held.delete(name);
			const i = queue.findIndex((q) => q.name === name);
			if (i >= 0) queue.splice(i, 1)[0]!.grant();
		});
	};
	const request = (name: string, opts: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (l: unknown) => unknown): Promise<unknown> => {
		if (!held.has(name)) return run(name, cb);
		if (opts.ifAvailable) return Promise.resolve(cb(null));
		return new Promise((resolve, reject) => {
			const q = { name, signal: opts.signal, grant: () => resolve(run(name, cb)) };
			queue.push(q);
			opts.signal?.addEventListener("abort", () => {
				const i = queue.indexOf(q);
				if (i >= 0) queue.splice(i, 1);
				reject(new Error("aborted"));
			});
		});
	};
	return { held, request: request as unknown as LockManager["request"] };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("signing lock", () => {
	it("the first tab signs, a second waits, and takes over when the first lets go", async () => {
		const locks = fakeLocks();
		const a = new AbortController();
		const b = new AbortController();
		let bLater = 0;
		expect(await holdSigningLock(locks, "w", () => {}, a.signal)).toBe(true);
		expect(await holdSigningLock(locks, "w", () => void bLater++, b.signal)).toBe(false);
		a.abort();
		await tick();
		await tick();
		expect(bLater).toBe(1);
		b.abort();
		await tick();
		expect(locks.held.size).toBe(0);
	});

	it("leaving the wallet and coming back in the same tab signs again", async () => {
		const locks = fakeLocks();
		const first = new AbortController();
		expect(await holdSigningLock(locks, "w", () => {}, first.signal)).toBe(true);
		first.abort();
		await tick();
		expect(await holdSigningLock(locks, "w", () => {}, new AbortController().signal)).toBe(true);
	});

	it("a page that closes while waiting in line never signs", async () => {
		const locks = fakeLocks();
		const a = new AbortController();
		const b = new AbortController();
		let bLater = 0;
		await holdSigningLock(locks, "w", () => {}, a.signal);
		await holdSigningLock(locks, "w", () => void bLater++, b.signal);
		b.abort();
		a.abort();
		await tick();
		await tick();
		expect(bLater).toBe(0);
		expect(locks.held.size).toBe(0);
	});
});

// Talks to the blind relay (src/relay/handler.ts). Sealing and checking
// documents happens here, on the device: the relay only moves bytes.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { type WalletKeys, open, seal, SEAT_PUB_HEX } from "./seal";

/**
 * Seat keys that change by repair (repairFlow.ts): a request carries the new key,
 * and once `threshold` other members approved it, that seat's documents must be
 * signed by the new key. Kept across reads; replayed from the start on every load.
 */
export interface KeyChanges {
	threshold?: number;
	total?: number;
	/** Members other than the seat who rejected a request (it is dead at total - threshold of them). */
	rejects: Map<string, Set<number>>;
	requests: Map<string, { seat: number; sign: string }>;
	approvals: Map<string, Set<number>>;
	done: Set<string>;
	/** Requests their own new device withdrew (signed with the request's key): never completed after that. */
	withdrawn: Set<string>;
	/** Seats now signing with a repaired device's key. The seat claims' keys stay pinned as they were. */
	current: Map<number, Uint8Array>;
}
export const newKeyChanges = (): KeyChanges => ({ rejects: new Map(), requests: new Map(), approvals: new Map(), done: new Set(), withdrawn: new Set(), current: new Map() });
const ridOf = (sign: string) => bytesToHex(sha256(hexToBytes(sign))).slice(0, 16);

export type PutResult = "created" | "same" | "taken";
export interface RawDoc { seq: number; path: string; body: Uint8Array }

export class RelayClient {
	constructor(
		private readonly baseUrl: string,
		private readonly keys: WalletKeys,
		private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
		/** A call (headers and body) with no answer by then fails, so a hung relay cannot freeze setup. */
		private readonly timeoutMs = 30_000,
	) {}

	/**
	 * One relay call, with its body read inside the time limit: a relay that sends headers and then
	 * stalls must time out too. A timed-out write is UNKNOWN (it may have landed): the next read shows it.
	 */
	private async call<T>(url: string, init: RequestInit, read: (res: Response) => Promise<T>, write = false): Promise<T> {
		const stop = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const s = Math.max(1, Math.round(this.timeoutMs / 1000));
		const late = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				// the plain reason first, so it wins the race over the aborted fetch's own error
				reject(new Error(write ? `the relay did not answer in ${s} s; the write may or may not have been saved; the next read will show it.` : `the relay did not answer in ${s} s; check the connection and try again`));
				stop.abort();
			}, this.timeoutMs);
		});
		try {
			return await Promise.race([this.fetchFn(url, { ...init, signal: stop.signal }).then(read), late]);
		} finally {
			clearTimeout(timer);
		}
	}

	private url(rest: string) {
		return `${this.baseUrl.replace(/\/$/, "")}/v1/w/${this.keys.walletId}${rest}`;
	}

	/** Writes once. "same" means an identical earlier write (a safe retry); "taken" means another writer got the slot. */
	async put(path: string, sealed: Uint8Array): Promise<PutResult> {
		return this.call(
			this.url(`/d/${path}`),
			{ method: "PUT", headers: { "x-conclave-access": this.keys.access }, body: sealed as Uint8Array<ArrayBuffer> },
			async (res): Promise<PutResult> => {
				if (res.status === 201) return "created";
				if (res.status === 200) return "same";
				if (res.status === 409) return "taken";
				throw new Error(`relay refused ${path}: ${res.status} ${await res.text()}`);
			},
			true,
		);
	}

	async list(after: number): Promise<{ docs: RawDoc[]; next: number }> {
		return this.call(this.url(`?after=${after}`), { headers: { "x-conclave-access": this.keys.access } }, async (res) => {
			if (res.status === 404) return { docs: [], next: after }; // nothing written yet
			if (!res.ok) throw new Error(`relay list failed: ${res.status}`);
			const body = (await res.json()) as { docs: { seq: number; path: string; body: string }[]; next: number };
			return {
				docs: body.docs.map((d) => ({ seq: d.seq, path: d.path, body: Uint8Array.from(atob(d.body), (c) => c.charCodeAt(0)) })),
				next: body.next,
			};
		});
	}
}

/**
 * Opens raw documents in order. A seat claim carries its own signing key (the
 * first claim of a seat wins at the relay); every other document must be
 * signed by the key its seat claimed. Documents that fail are dropped and
 * reported, never trusted.
 */
export function openDocs(keys: WalletKeys, raw: RawDoc[], known: Map<number, Uint8Array>, changes: KeyChanges = newKeyChanges()) {
	const opened: { path: string; by: number; body: unknown }[] = [];
	const rejected: { path: string; reason: string }[] = [];
	for (const d of raw) {
		try {
			const seatClaim = /^seat\/(\d+)$/.exec(d.path);
			const request = /^repair\/([1-9]\d?)\/([0-9a-f]{16})\/request$/.exec(d.path);
			const approval = /^repair\/([1-9]\d?)\/([0-9a-f]{16})\/approve\/([1-9]\d?)$/.exec(d.path);
			const withdraw = /^repair\/([1-9]\d?)\/([0-9a-f]{16})\/withdraw$/.exec(d.path);
			const env = open(keys, d.path, d.body, (by, body) => {
				if (seatClaim) {
					if (Number(seatClaim[1]) !== by) return undefined;
					return hexToBytes((body as { sign: string }).sign);
				}
				if (request) {
					// Signed by the new key it asks for, which the slot's name is bound to.
					const sign = String((body as { sign?: unknown })?.sign ?? "");
					if (Number(request[1]) !== by || !SEAT_PUB_HEX.test(sign) || ridOf(sign) !== request[2]) return undefined;
					return hexToBytes(sign);
				}
				if (withdraw) {
					// Only the request's own key can withdraw it.
					const req = changes.requests.get(`${withdraw[1]}/${withdraw[2]}`);
					return req && Number(withdraw[1]) === by ? hexToBytes(req.sign) : undefined;
				}
				return changes.current.get(by) ?? known.get(by);
			});
			if (d.path === "params" && env.by === 1 && changes.threshold === undefined) {
				const t = Number((env.body as { threshold?: unknown })?.threshold);
				const n = Number((env.body as { total?: unknown })?.total);
				if (Number.isInteger(t) && t >= 2 && Number.isInteger(n) && n >= t) {
					changes.threshold = t;
					changes.total = n;
				}
			}
			if (withdraw) changes.withdrawn.add(`${withdraw[1]}/${withdraw[2]}`);
			const reject = /^repair\/([1-9]\d?)\/([0-9a-f]{16})\/reject\/([1-9]\d?)$/.exec(d.path);
			if (reject && Number(reject[3]) === env.by && Number(reject[1]) !== env.by && changes.requests.has(`${reject[1]}/${reject[2]}`)) {
				const k = `${reject[1]}/${reject[2]}`;
				const set = changes.rejects.get(k) ?? new Set<number>();
				set.add(env.by);
				changes.rejects.set(k, set);
				// Enough members said no that it could never reach the threshold: it can no longer complete.
				if (changes.threshold && changes.total && set.size >= Math.max(1, changes.total - changes.threshold)) changes.withdrawn.add(k);
			}
			if (request) changes.requests.set(`${request[1]}/${request[2]}`, { seat: Number(request[1]), sign: (env.body as { sign: string }).sign });
			if (approval && Number(approval[3]) === env.by && Number(approval[1]) !== env.by) {
				const k = `${approval[1]}/${approval[2]}`;
				const req = changes.requests.get(k);
				// An approval written before its request counts for nothing (as in repairFlow.ts).
				const set = changes.approvals.get(k) ?? new Set<number>();
				if (req) set.add(env.by);
				changes.approvals.set(k, set);
				if (req && changes.threshold && set.size >= changes.threshold && !changes.done.has(k) && !changes.withdrawn.has(k)) {
					changes.done.add(k);
					changes.current.set(req.seat, hexToBytes(req.sign)); // from here on, this seat signs with its repaired device's key
				}
			}
			if (seatClaim) {
				const key = hexToBytes((env.body as { sign: string }).sign);
				const pinned = known.get(env.by);
				// A seat's key is fixed once seen: a different claim later is refused.
				if (pinned && bytesToHex(pinned) !== bytesToHex(key)) throw new Error("seat already belongs to another key");
				known.set(env.by, key);
			}
			opened.push({ path: d.path, by: env.by, body: env.body });
		} catch (e) {
			rejected.push({ path: d.path, reason: (e as Error).message });
		}
	}
	return { opened, rejected };
}

export { seal };

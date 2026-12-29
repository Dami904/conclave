// Runs wallet setup against the relay: read new documents, open and check
// them, advance the state machine, seal and write what it asks for. The
// caller persists `state` after every step (it holds this seat's secrets).
import { canonical } from "./canonical";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { type RelayClient, newKeyChanges, openDocs } from "./relayClient";
import { type WalletKeys, seal } from "./seal";
import { type Doc, type SetupState, type SetupStatus, advance, confirmCode } from "./setup";

/** Documents checked between pauses (see fetchNow). */
const CHECK_GROUP = 16;

export class SetupSession {
	private cursor = 0;
	private docList: Doc[] = [];
	private readonly paths = new Set<string>();
	private reading: Promise<unknown> = Promise.resolve();
	private readonly seatKeys = new Map<number, Uint8Array>();
	private readonly keyChanges = newKeyChanges();
	/** Documents that failed their checks, for the screen and the logs. */
	readonly rejected: { path: string; reason: string }[] = [];
	/** What the last step returned. */
	lastStatus?: SetupStatus;

	constructor(
		private readonly relay: RelayClient,
		private readonly keys: WalletKeys,
		public state: SetupState,
		private readonly persist: (s: SetupState) => void | Promise<void> = () => {},
	) {
		for (const [seat, k] of Object.entries(state.seatKeys ?? {})) this.seatKeys.set(Number(seat), hexToBytes(k));
	}

	/** One round: fetch, advance, write. Returns what to show. */
	async step(): Promise<SetupStatus> {
		await this.fetch();
		const r = advance(this.state, this.docList);
		this.state = r.state;
		// Persist before writing: if the device dies mid-write, it resumes with
		// the same secrets and the write-once relay accepts the identical retry.
		await this.persist(this.state);
		const by = this.state.seat ?? this.state.claiming;
		for (const w of r.writes) {
			if (by === undefined) throw new Error("no seat to write as");
			if (w.path.startsWith("stop/")) {
				// The note telling the team that a code did not match. Cleared only once it is on the
				// relay (or already there from this seat: a lost reply), so a failed write is retried;
				// a failure never hides this device's own "stopped" screen.
				try {
					const res = await this.relay.put(w.path, seal(this.keys, w.path, by, hexToBytes(this.state.signSecret), w.body));
					if (res === "taken") {
						await this.fetch();
						const there = this.docList.find((d) => d.path === w.path);
						if (there?.by !== by) console.error("setup: stop note slot holds another seat's document", { walletId: this.state.walletId, seat: by, path: w.path });
					}
					this.state = { ...this.state, tellStop: undefined };
					await this.persist(this.state);
				} catch (e) {
					console.error("setup: could not send the stop note; will retry", { walletId: this.state.walletId, seat: by, path: w.path, error: e });
					this.lastStatus = r.status;
					return r.status;
				}
				continue;
			}
			const result = await this.relay.put(w.path, seal(this.keys, w.path, by, hexToBytes(this.state.signSecret), w.body));
			if (result === "taken" && !w.path.startsWith("seat/") && w.path !== "params") {
				throw new Error(`another device already wrote ${w.path} for this seat`);
			}
		}
		if (r.writes.length) {
			await this.fetch();
			return this.step();
		}
		this.lastStatus = r.status;
		return r.status;
	}

	/** Every opened, checked document so far, in relay order. */
	get docs(): readonly Doc[] {
		return this.docList;
	}

	/**
	 * A seat's signing keys as of what has been read: `current` (its repaired device's key, if
	 * a repair finished, else its claim key) and `claim` (the key its seat claim pinned).
	 */
	seatKeysOf(seat: number): { current?: Uint8Array; claim?: Uint8Array } {
		const claim = this.seatKeys.get(seat);
		return { current: this.keyChanges.current.get(seat) ?? claim, claim };
	}

	/** Reads anything new from the relay. */
	async refresh() {
		await this.fetch();
	}

	/** Seals and writes one document as this seat. "taken" means the slot already holds something else. */
	async write(path: string, body: unknown) {
		const seat = this.state.seat;
		if (seat === undefined) throw new Error("no seat yet");
		const r = await this.relay.put(path, seal(this.keys, path, seat, hexToBytes(this.state.signSecret), body));
		await this.fetch();
		return r;
	}

	/**
	 * Writes, and when the relay says the slot is taken, checks that what is there is ours
	 * (a retry: seals use fresh nonces, so a repeat is never byte-identical). Throws if
	 * someone else holds the slot.
	 */
	/**
	 * Writes, and on "taken" checks what holds the slot: "same" only if it is this exact
	 * document (or, with `anyOfMine`, any document of this seat: for writes that are sealed
	 * afresh each try but mean the same thing). Otherwise throws.
	 */
	async writeChecked(path: string, body: unknown, opts: { anyOfMine?: boolean } = {}) {
		const r = await this.write(path, body);
		if (r !== "taken") return r;
		const there = this.docList.find((d) => d.path === path);
		if (there && there.by === this.state.seat && (opts.anyOfMine || canonical(there.body) === canonical(body))) return "same" as const;
		throw new Error(`the relay slot ${path} holds someone else's document`);
	}

	/** The member chose a teammate's code (null = "none of these"). */
	async confirm(seat: number, picked: string | null): Promise<SetupStatus> {
		this.state = confirmCode(this.state, this.docList, seat, picked);
		await this.persist(this.state);
		return this.step();
	}

	/**
	 * Reads run one at a time: two overlapping reads start from the same cursor
	 * and would both append the same documents (a repeated approval then broke
	 * signing). Paths are write-once on the relay, so a path is kept only once.
	 */
	private fetch(): Promise<void> {
		const run = this.reading.then(() => this.fetchNow());
		this.reading = run.catch(() => undefined);
		return run;
	}

	private async fetchNow() {
		for (;;) {
			const { docs, next } = await this.relay.list(this.cursor);
			if (!docs.length) return;
			// Checked in small groups, in relay order, letting the page breathe between them: a
			// post-quantum signature takes milliseconds to check, and a page holds up to 256.
			for (let i = 0; i < docs.length; i += CHECK_GROUP) {
				if (i) await new Promise((r) => setTimeout(r, 0));
				const { opened, rejected } = openDocs(this.keys, docs.slice(i, i + CHECK_GROUP), this.seatKeys, this.keyChanges);
				for (const d of opened) {
					if (this.paths.has(d.path)) continue;
					this.paths.add(d.path);
					this.docList.push(d);
				}
				this.rejected.push(...rejected);
				for (const r of rejected) console.error("document rejected", { walletId: this.keys.walletId, path: r.path, reason: r.reason });
			}
			this.cursor = next;
			await this.pinSeatKeys();
		}
	}

	private async pinSeatKeys() {
		const pinned = this.state.seatKeys ?? {};
		if ([...this.seatKeys.keys()].every((seat) => pinned[seat])) return;
		const all: Record<number, string> = { ...pinned };
		for (const [seat, k] of this.seatKeys) all[seat] ??= bytesToHex(k);
		this.state = { ...this.state, seatKeys: all };
		await this.persist(this.state);
	}
}

// Keeps a copy of the pool's public history, because RPC forgets events after
// about 7 days and a device needs every commitment to build the tree. The copy
// is untrusted: devices check its root and their notes' nullifiers against the
// pool (src/core/poolReader.ts). Node only.
import { closeSync, copyFileSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import type { rpc } from "@stellar/stellar-sdk";
import { type PoolHistory, emptyHistory, syncHistory } from "../core/history";
import { type HistoryJson, historyFromJson, historyToJson } from "../core/historyCodec";

export interface MirrorLog { info(msg: string, f?: object): void; error(msg: string, f?: object): void }

export class HistoryMirror {
	private history: PoolHistory;
	private timer?: ReturnType<typeof setInterval>;
	private running?: Promise<void>;
	lastError?: string;
	/** Time of the last sync that succeeded (ms), for /health. */
	lastSyncAt?: number;
	/** What was last written: rewrite only on new events, or after a long quiet stretch. */
	private written = { commitments: -1, nullifiers: -1, at: 0 };

	constructor(
		private readonly server: rpc.Server,
		private readonly pool: string,
		deployedLedger: number,
		private readonly file: string,
		private readonly log: MirrorLog,
	) {
		this.history = this.load(deployedLedger);
		this.written = { commitments: this.history.commitments.length, nullifiers: this.history.nullifiers.length, at: Date.now() };
	}

	/** The saved copy; if it is unreadable, the one before it; else empty (logged: it may not be rebuildable from RPC). */
	private load(deployedLedger: number): PoolHistory {
		for (const f of [this.file, `${this.file}.bak`]) {
			if (!existsSync(f)) continue;
			try {
				return historyFromJson(JSON.parse(readFileSync(f, "utf8")) as HistoryJson);
			} catch (error) {
				this.log.error("pool history copy unreadable", { file: f, error: (error as Error).message });
			}
		}
		if (existsSync(this.file)) this.log.error("starting the pool history copy from empty; events older than ~7 days cannot be read again from RPC");
		return emptyHistory(deployedLedger);
	}

	/** Writes atomically and durably: temp file, flushed to disk, then renamed; the previous copy is kept as .bak. */
	private save() {
		const tmp = `${this.file}.tmp`;
		const fd = openSync(tmp, "w");
		try {
			writeSync(fd, JSON.stringify(historyToJson(this.history)));
			fsyncSync(fd);
		} finally {
			closeSync(fd);
		}
		if (existsSync(this.file)) copyFileSync(this.file, `${this.file}.bak`);
		renameSync(tmp, this.file);
		this.written = { commitments: this.history.commitments.length, nullifiers: this.history.nullifiers.length, at: Date.now() };
	}

	/** One sync from RPC; concurrent calls share the run. */
	sync(): Promise<void> {
		this.running ??= (async () => {
			try {
				const before = this.history.commitments.length;
				this.history = await syncHistory(this.server, this.pool, this.history);
				const changed = this.history.commitments.length !== this.written.commitments || this.history.nullifiers.length !== this.written.nullifiers;
				// Also save the RPC scan position every 30 minutes: in a quiet pool a stale one would fall
				// out of RPC's ~7-day window, and a restart could then never sync again.
				if (changed || Date.now() - this.written.at > 30 * 60_000) this.save();
				if (this.history.commitments.length !== before) this.log.info("pool history mirror", { commitments: this.history.commitments.length, lastLedger: this.history.lastLedger });
				this.lastError = undefined;
				this.lastSyncAt = Date.now();
			} catch (error) {
				// Keep serving what we have; the next round tries again.
				this.lastError = (error as Error).message;
				this.log.error("pool history mirror sync failed", { error: this.lastError });
			} finally {
				this.running = undefined;
			}
		})();
		return this.running;
	}

	start(everyMs = 10_000) {
		void this.sync();
		this.timer = setInterval(() => void this.sync(), everyMs);
	}

	stop() {
		clearInterval(this.timer);
	}

	/** The last ledger the copy has seen. */
	get lastLedger(): number {
		return this.history.lastLedger;
	}

	/** The history from commitment `from` on (all nullifiers). */
	read(from: number): HistoryJson {
		const j = historyToJson(this.history, Math.max(0, from));
		delete j.cursor;
		return j;
	}

	/** The same, as JSON text, built once per history state (the route is public, so repeat calls must be cheap). */
	private texts = new Map<number, string>();
	private textsFor?: PoolHistory;
	readText(from: number): string {
		if (this.textsFor !== this.history) {
			this.texts.clear();
			this.textsFor = this.history;
		}
		let text = this.texts.get(from);
		if (text === undefined) {
			text = JSON.stringify(this.read(from));
			if (this.texts.size >= 32) this.texts.clear(); // bounded: callers choose `from`
			this.texts.set(from, text);
		}
		return text;
	}
}

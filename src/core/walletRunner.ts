// Runs a ready wallet on one device: reads the relay and the pool, checks
// every open proposal on this device, signs when chosen, and (on the
// proposer's device) combines, proves and submits. Network pieces are
// injected so the same code runs in the browser and in tests.
import { bytesToHex } from "@noble/hashes/utils.js";
import { helperWrites, repairCode, repairViews } from "./repairFlow";
import { MAX_ROUNDS, type SignerState, ownSlot, type SpendView, aggregate, approve, forgetAllRounds, forgetNonces, roundKey, showsMyCommit, signIfChosen, signingSet, spendViews, staleRounds, unsentCommit } from "./approval";
import type { CircuitHasher } from "./hasher";
import type { PoolHistory } from "./history";
import type { PoolReader } from "./poolReader";
import { formatReceiveAddress } from "./noteBox";
import { EXPIRY_LEDGERS, DEFAULT_EXPIRY, type ExpiryChoice, expiryLedgers, type CheckedProposal, type Intent, type Proposal, type ProposalContext, buildProposal, checkMemo, checkProposal, offWords, pastWords, xlm } from "./proposal";
import { parseReceiveAddress } from "./noteBox";
import { canonical } from "./canonical";
import { movePlan } from "./move";
import { BATCH_EXPIRY_LEDGERS, type BatchItem, batchViews, checkPlan, intentOf, matchesStep } from "./batch";
import { signingKey } from "./setup";
import type { SetupSession } from "./setupSession";
import { type WalletView, scanWallet } from "./wallet";
import type { TransactResult } from "../relayer/transact";
import type { AssetCode } from "./assets";

export interface RunnerDeps {
	hasher(): Promise<CircuitHasher>;
	history(): Promise<PoolHistory>;
	latestLedger(): Promise<number>;
	relayerAddress(): Promise<string>;
	prove(checked: CheckedProposal, sig: { s: bigint; e: bigint }): Promise<{ proof: { a: string; b: string; c: string }; seconds: number }>;
	submit(checked: CheckedProposal, proof: { a: string; b: string; c: string }): Promise<TransactResult & { retryAfterSec?: number }>;
	/** Read-only pool calls, to check the history copy against the chain. */
	reader: PoolReader;
	/** Drop a history copy that failed its check, so the next pass reads it again. */
	resetHistory?(): void;
	pool: string;
	token: string;
	/** The pool's asset, for wording and the faucet cap (XLM if not given). */
	asset?: AssetCode;
	/** Clock for retry and stand-in waits (tests replace it). */
	now?(): number;
}

/** When a proposal says it was made; older ones were always open 24 hours. */
function proposedAt(p: { at?: unknown; expiry?: unknown }): number | undefined {
	if (typeof p.expiry !== "number") return undefined;
	return typeof p.at === "number" && p.at <= p.expiry && p.at >= p.expiry - EXPIRY_LEDGERS - 120 ? p.at : p.expiry - EXPIRY_LEDGERS;
}

/** The batch step a proposal claims to be, if well formed. */
function batchTag(p: unknown): { id: string; step: number } | undefined {
	const b = (p as { batch?: { id?: unknown; step?: unknown } }).batch;
	return b && typeof b.id === "string" && /^[0-9a-f]{12}$/.test(b.id) && Number.isInteger(b.step) ? { id: b.id, step: b.step as number } : undefined;
}
const KINDS: readonly Intent["kind"][] = ["deposit", "pay", "withdraw"];

export interface ProposalStatus {
	id: string;
	by: number;
	/** The kind the proposal names, for wording only (the proposal itself is checked separately). */
	kind?: Intent["kind"];
	words?: string;
	refused?: string;
	approvals: number[];
	threshold: number;
	signingSet?: number[];
	shares: number[];
	sent?: string;
	mine: boolean;
	iApproved: boolean;
	note?: string;
	/** The proposer's note for the members. */
	memo?: string;
	/** Who it pays, as the proposal names it (for matching this device's address book; the words are what is checked). */
	to?: string;
	/** Called off: nobody signs or sends it. */
	cancelled?: boolean;
	/** Seats that asked to call it off (it needs the proposer, or `threshold` of them). */
	cancelBy?: number[];
	/** It passed its expiry ledger without being sent. */
	expired?: boolean;
	/** The ledger after which the pool refuses it. */
	expiry?: number;
	/** The ledger it was proposed at (as the proposer says; for display). */
	proposedAt?: number;
	/** A step of an approved batch, as the proposal claims (matched against the plan before anyone acts on it). */
	batch?: { id: string; step: number };
}

export interface BatchStatus {
	/** Approved, but waiting for another open payment (one at a time): `note` says so. Not a problem. */
	held?: boolean;
	id: string;
	by: number;
	items: BatchItem[];
	approvers: number[];
	threshold: number;
	iApproved: boolean;
	cancelled: boolean;
	expired: boolean;
	/** Steps sent so far, from the first. */
	stepsSent: number;
	done: boolean;
	/** The open proposal for the next step, if any. */
	current?: string;
	note?: string;
}

/** A note another wallet sent to this team. The sender is not visible to anyone. */
export interface Received { index: number; amount: bigint; ledger: number }

export interface WalletSnapshot {
	balance: bigint;
	received: Received[];
	address: string;
	seat: number;
	threshold: number;
	total: number;
	ledger: number;
	proposals: ProposalStatus[];
	open: boolean;
	/** Requests to repair a member's lost device (repairFlow.ts). */
	repairs: RepairStatus[];
	batches: BatchStatus[];
}

export interface RepairStatus {
	seat: number;
	rid: string;
	/** The name the request gives (the seat's real name is in the members list). */
	name: string;
	/** What the person reads out; approve only if it matches. */
	code: string;
	approvers: number[];
	/** Once enough members approved: who rebuilds the share. */
	helpers?: number[];
	/** Every helper has sent its part to the new device. */
	done: boolean;
	/** Another request for the same seat is open: neither can be approved. */
	conflict: boolean;
	/** Helpers whose part has not reached the new device yet. */
	waitingFor?: number[];
	/** What went wrong on this device while helping, if anything. */
	trouble?: string;
	/** Members who said it is not the person's. */
	rejecters: number[];
}

/** How long to wait for a "confirmed" spend to show up on chain before trying again (~5 minutes). */
const AWAIT_LEDGERS = 60;
/** Waits between sends after an unclear answer: 30 s, doubling, at most 10 minutes. */
const RETRY_FIRST_MS = 30_000;
const RETRY_MAX_MS = 600_000;
/**
 * A signing round with its set fixed but shares missing this long has a quiet
 * member: any member opens a new round. And a payment fully signed but not
 * sent this long (the proposer's device is gone) may be sent by any member.
 */
export const STAND_IN_MS = 600_000;

/** Longest recipient text shown: a receive address is about 2,100 characters (2.1 KB); anything longer is not one. */
const MAX_TO = 4096;

export class WalletRunner {
	/** This wallet's receive address, marked with its pool's asset. */
	private ownAddress() {
		return { ...this.wallet!.address, asset: this.deps.asset ?? "XLM" };
	}

	private wallet?: WalletView;
	private ctx?: ProposalContext;
	private ledger = 0;
	private readonly notes = new Map<string, string>();
	private readonly busy = new Set<string>();
	/** Refused by the relayer or pool (a definite no): not resent automatically. */
	private readonly refusedByPool = new Set<string>();
	private readonly knownRoots = new Set<bigint>();
	/** Note index -> history ledger at which the pool said it was unspent. */
	private readonly unspentAt = new Map<number, number>();
	/** Proposal id -> commitments of the outputs it pays back to this team. */
	private readonly ownOutputs = new Map<string, bigint[]>();
	/**
	 * Proposals the relayer called confirmed, not yet seen in the pool history.
	 * "Sent" is written only when the spend's own outputs (random per proposal)
	 * appear on chain: neither another payment that spent the same note nor a
	 * relayer that lies can produce them.
	 */
	private readonly awaiting = new Map<string, { outputs: bigint[]; tx?: string; sinceLedger: number }>();
	/** After an unclear answer: when to try again, and how long the last wait was. */
	private readonly retry = new Map<string, { at: number; waitMs: number }>();
	/** A proof already made for a proposal, reused when sending again (making one takes ~a minute). */
	private readonly proofs = new Map<string, { a: string; b: string; c: string }>();
	private history?: PoolHistory;
	/** Refusals not yet recorded on the relay (the write failed): retried every pass. */
	private readonly refusalToRecord = new Map<string, string>();
	/** When this device first saw a round stall (or a signed payment go unsent). */
	private readonly stalledSince = new Map<string, number>();

	constructor(
		private readonly session: SetupSession,
		public signer: SignerState,
		private readonly persistSigner: (s: SignerState) => void | Promise<void>,
		private readonly deps: RunnerDeps,
		/** False in a second tab: only one tab may sign (see the plan's one-tab rule). */
		private readonly canSign: boolean,
	) {}

	private now(): number {
		return this.deps.now ? this.deps.now() : Date.now();
	}

	private get params() {
		const p = this.session.state.params;
		if (!p || !this.session.state.key) throw new Error("wallet setup is not finished");
		return p;
	}

	private async refresh(): Promise<void> {
		const [hasher, history, ledger, relayer] = await Promise.all([this.deps.hasher(), this.deps.history(), this.deps.latestLedger(), this.deps.relayerAddress(), this.session.refresh()]);
		const s = this.session.state;
		const team = { groupKey: [BigInt(`0x${s.groupKey![0]}`), BigInt(`0x${s.groupKey![1]}`)] as [bigint, bigint], viewKey: BigInt(s.viewKey!) };
		const wallet = await scanWallet(hasher, team, history);
		await this.checkAgainstPool(wallet, history);
		this.wallet = wallet;
		this.history = history;
		this.ctx = { hasher, team, wallet, pool: this.deps.pool, token: this.deps.token, asset: this.deps.asset, relayer };
		this.ledger = ledger;
	}

	/**
	 * The history may come from a cache or a mirror, so it is checked against
	 * the pool: the tree root (covers every commitment) must be one the pool
	 * knows, and each unspent note of ours must really be unspent.
	 */
	private async checkAgainstPool(wallet: WalletView, history: PoolHistory) {
		if (history.commitments.length) {
			const root = wallet.tree.root();
			if (!this.knownRoots.has(root)) {
				if (!(await this.deps.reader.isKnownRoot(root))) {
					this.deps.resetHistory?.();
					throw new Error("The pool history this device read does not match the chain. Reading it again.");
				}
				this.knownRoots.add(root);
			}
		}
		for (const n of wallet.notes) {
			if (n.spent || this.unspentAt.get(n.index) === history.lastLedger) continue;
			if (await this.deps.reader.isSpent(n.nullifier)) {
				// The copy left out a nullifier: trust the pool.
				console.error("history copy is missing a spend of one of our notes", { index: n.index });
				n.spent = true;
			} else {
				this.unspentAt.set(n.index, history.lastLedger);
			}
		}
		wallet.balance = wallet.notes.filter((n) => !n.spent).reduce((sum, n) => sum + n.amount, 0n);
	}

	/** The commitment of the output a proposal pays back to this team (none if it pays back nothing). */
	private async ownOutputsOf(v: SpendView): Promise<bigint[]> {
		let outs = this.ownOutputs.get(v.id);
		if (!outs) {
			const hasher = await this.deps.hasher();
			const p = v.proposal!.body;
			const k = p.kind === "pay" ? 1 : 0; // deposit and cash out return output 0, a payment its change in output 1
			const o = p.outputs[k];
			outs = o && BigInt(o.amount) > 0n ? [await hasher.output(BigInt(o.amount), this.wallet!.owner, BigInt(o.blinding))] : [];
			this.ownOutputs.set(v.id, outs);
		}
		return outs;
	}

	/** Notes paid to this team by others: everything that is not an output of its own proposals. */
	private async received(): Promise<Received[]> {
		const mine = new Set<bigint>();
		for (const v of this.views()) for (const c of await this.ownOutputsOf(v)) mine.add(c);
		const ledgerOf = new Map(this.history!.commitments.map((c) => [c.index, c.ledger]));
		return this.wallet!.notes
			.filter((n) => !mine.has(n.commitment))
			.map((n) => ({ index: n.index, amount: n.amount, ledger: ledgerOf.get(n.index) ?? 0 }));
	}

	private views(): SpendView[] {
		return spendViews([...this.session.docs], this.session.state.params?.threshold ?? 1);
	}

	/** True once `key` has been stalled for STAND_IN_MS, as seen by this device. */
	private stalledFor(key: string, stalled: boolean): boolean {
		if (!stalled) {
			this.stalledSince.delete(key);
			return false;
		}
		const since = this.stalledSince.get(key) ?? this.now();
		this.stalledSince.set(key, since);
		return this.now() - since >= STAND_IN_MS;
	}

	/** Publish an approval for the current round; nonces are saved first. */
	private async commit(v: SpendView): Promise<void> {
		const r = approve(this.signer, signingKey(this.session.state), v, this.session.state.seat!);
		await this.setSigner(r.state);
		await this.publishCommit(v, r.write);
	}

	/**
	 * Writes this seat's commitment. "taken" is not proof another device or tab committed first:
	 * an earlier write of ours may have landed with its reply lost (a timeout). The slot is read
	 * again, and the nonces are kept when it holds this device's own commitment.
	 */
	private async publishCommit(v: SpendView, write: { path: string; body: unknown }): Promise<void> {
		const put = await this.session.write(write.path, write.body);
		if (put !== "taken") return;
		await this.session.refresh();
		const now = this.views().find((x) => x.id === v.id && x.round === v.round);
		if (now && showsMyCommit(this.signer, now, this.session.state.seat!)) return;
		// Another device or tab of this seat committed first: these nonces must never sign.
		await this.setSigner(forgetNonces(this.signer, v.id, v.round));
		throw new Error("this seat already approved from another device or tab");
	}

	private async setSigner(s: SignerState) {
		this.signer = s;
		await this.persistSigner(s);
	}

	private ticking?: Promise<WalletSnapshot>;

	/**
	 * One pass: refresh, check, sign, send. Returns what to show. Passes never
	 * overlap (a caller during a pass gets that pass's result), so signing
	 * state is only ever changed by one pass at a time.
	 */
	tick(): Promise<WalletSnapshot> {
		this.ticking ??= this.tickNow().finally(() => (this.ticking = undefined));
		return this.ticking;
	}

	private async tickNow(): Promise<WalletSnapshot> {
		await this.refresh();
		const { threshold, total } = this.params;
		const me = this.session.state.seat!;
		const key = signingKey(this.session.state);
		const proposals: ProposalStatus[] = [];
		for (const [id, reason] of this.refusalToRecord) {
			try {
				await this.session.write(ownSlot(key, `spend/${id}/refused/${me}`), { reason });
				this.refusalToRecord.delete(id);
			} catch (error) {
				console.error("recording a refusal failed; will try again", { id, error: (error as Error).message });
			}
		}

		// Repairs this member approved and helps with: their steps run here (approving is the member's own act).
		// A repair that goes wrong is noted and skipped; it never stops the wallet.
		if (this.canSign) {
			const { writes, failed } = helperWrites(this.session.state, this.session.docs, threshold);
			for (const f of failed) this.repairTrouble(f.seat, f.rid, f.error);
			for (const w of writes) {
				try {
					await this.session.writeChecked(w.path, w.body, { anyOfMine: true });
					const ok = /^repair\/(\d+)\/([0-9a-f]{16})\//.exec(w.path);
					if (ok) this.repairProblems.delete(`${ok[1]}/${ok[2]}`);
				} catch (e) {
					const m = /^repair\/(\d+)\/([0-9a-f]{16})\//.exec(w.path);
					this.repairTrouble(Number(m?.[1]), m?.[2] ?? "", (e as Error).message);
				}
			}
		}

		for (const v of this.views()) {
			const p = v.proposal!.body;
			const rk = roundKey(v.id, v.round);
			const st: ProposalStatus = {
				id: v.id, by: v.proposal!.by, approvals: [...(v.approvedEver ?? [])], threshold,
				signingSet: signingSet(v, threshold), shares: [...v.shares.keys()], sent: v.sent?.tx,
				kind: KINDS.find((k) => k === (p as { kind?: unknown }).kind),
				mine: v.proposal!.by === me, iApproved: !!v.approvedEver?.has(me) || !!this.signer.nonces[rk],
				note: this.notes.get(v.id),
				memo: typeof (p as { memo?: unknown }).memo === "string" ? (p as { memo: string }).memo : undefined,
				// whole, never cut: a receive address carries a post-quantum key (about 2,100 characters), and its
				// check code and address-book name are worked out from all of it
				to: typeof p.to === "string" && p.to.length <= MAX_TO ? p.to : undefined,
				cancelBy: v.cancelBy?.length ? [...v.cancelBy] : undefined,
				expiry: typeof p.expiry === "number" ? p.expiry : undefined,
				batch: batchTag(p),
				proposedAt: proposedAt(p),
			};
			proposals.push(st);
			// A "sent" document is a member's word. Believe it when the proposal's own output is on the pool;
			// a lie would otherwise stop everyone sending. (A payment that returns nothing cannot be checked.)
			const sentOnChain = v.sent && (await this.ownOutputsOf(v)).every((c) => this.history!.commitments.some((x) => x.commitment === c));
			if (v.sent && !sentOnChain) {
				st.sent = undefined;
				st.note = `Seat ${v.sent.by} marked this sent, but the pool does not show it yet.`;
			}
			if (v.sent && sentOnChain) {
				const trusted = v.sent.by === v.proposal!.by || !!v.approvedEver?.has(v.sent.by);
				const mineSent = this.awaiting.get(v.id);
				if (!trusted) {
					st.sent = mineSent?.tx ?? "confirmed on the pool";
					// We sent it ourselves: record our own word next to the untrusted one.
					if (mineSent) await this.session.write(ownSlot(key, `spend/${v.id}/sent/${me}`), { tx: mineSent.tx ?? "confirmed" }).catch(() => undefined);
				}
				st.words = pastWords(p, this.deps.asset);
				this.awaiting.delete(v.id);
				const pendingHere = Object.keys(this.signer.pendingShares ?? {}).filter((k) => k === v.id || k.startsWith(`${v.id}/`));
				if (this.canSign && pendingHere.length) {
					const rest = { ...this.signer.pendingShares };
					for (const k of pendingHere) delete rest[k];
					await this.setSigner({ ...this.signer, pendingShares: rest });
				}
				if (this.canSign && Object.keys(this.signer.nonces).some((k) => k === v.id || k.startsWith(`${v.id}/`))) {
					await this.setSigner(forgetAllRounds(this.signer, v.id));
				}
				continue;
			}
			const wait = this.awaiting.get(v.id);
			if (wait) {
				const onChain = new Set(this.history!.commitments.map((c) => c.commitment));
				if (wait.outputs.every((c) => onChain.has(c))) {
					// Seen on chain: record it. If the write fails, the next pass tries again.
					await this.session.write(ownSlot(key, `spend/${v.id}/sent/${me}`), { tx: wait.tx ?? `seen at ledger ${this.history!.lastLedger}` });
					this.awaiting.delete(v.id);
					st.sent = wait.tx ?? "confirmed";
					st.words = pastWords(p, this.deps.asset);
					continue;
				}
				if (this.ledger > wait.sinceLedger + AWAIT_LEDGERS) {
					console.error("relayer said confirmed, but the outputs never appeared", { id: v.id, tx: wait.tx });
					this.awaiting.delete(v.id);
					this.notes.set(v.id, "The relayer said it was sent, but the pool does not show it. Trying again.");
				} else {
					st.note = "Sent. Waiting to see it on the pool…";
					continue;
				}
			}

			if (v.cancelled) {
				// A cancel never hides a send that may have happened: if anyone tried to submit it,
				// look at the pool first, and wait for it to land or expire.
				const tried = !!v.attemptBy?.length || this.busy.has(v.id) || this.retry.has(v.id) || this.proofs.has(v.id);
				if (tried) {
					if (await this.landed(v)) {
						st.sent = "confirmed on the pool";
						st.words = pastWords(p, this.deps.asset);
						st.note = "Carried out on the pool before it was called off.";
						if (this.canSign) await this.session.write(ownSlot(key, `spend/${v.id}/sent/${me}`), { tx: "confirmed on the pool" }).catch(() => undefined);
						continue;
					}
					if (!(typeof p.expiry === "number" && this.ledger > p.expiry)) {
						st.words = offWords(p, this.deps.asset);
						st.note = "Called off, but a member had already tried to send it. Waiting to see whether it lands before it expires.";
						continue;
					}
				}
				st.cancelled = true;
				st.words = offWords(p, this.deps.asset);
				await this.dropSigningState(v.id);
				continue;
			}

			if (v.refused) {
				st.refused = `Not sent: ${v.refused.reason}`;
				if (this.canSign && Object.keys(this.signer.nonces).some((k) => k === v.id || k.startsWith(`${v.id}/`))) {
					await this.setSigner(forgetAllRounds(this.signer, v.id));
				}
				continue;
			}
			let checked: CheckedProposal | undefined;
			try {
				checked = await checkProposal(this.ctx!, p, this.ledger);
				st.words = checked.words;
			} catch (e) {
				st.refused = (e as Error).message;
				if (typeof p.expiry === "number" && this.ledger > p.expiry) {
					st.expired = true;
					st.words = offWords(p, this.deps.asset); // what it was, though it can no longer be checked or sent
				}
			}
			// Applied on the pool but nobody recorded it yet (for example the sender's tab closed).
			if (!checked && p.inputs.some((i) => i.index !== null) && st.refused?.includes("already spent")) {
				st.note = "This was already carried out on the pool.";
			}
			if (!this.canSign) continue;

			// Our nonces for a proposal we can no longer vouch for are deleted, never used.
			if (!checked && Object.keys(this.signer.nonces).some((k) => k === v.id || k.startsWith(`${v.id}/`))) {
				await this.setSigner(forgetAllRounds(this.signer, v.id));
				continue;
			}
			if (!checked) continue;

			// Nonces from rounds that were replaced must never sign: delete them.
			const stale = staleRounds(this.signer, v);
			if (stale.length) {
				let s = this.signer;
				for (const r of stale) s = forgetNonces(s, v.id, r);
				await this.setSigner(s);
			}
			// An approval saved here but not on the relay (its write timed out on the way): send it again.
			const unsent = unsentCommit(this.signer, key, v, me);
			if (unsent) {
				await this.publishCommit(v, unsent).catch((e) => console.error("re-sending an approval failed", { id: v.id, error: (e as Error).message }));
				continue; // the next pass sees it
			}
			// A stand-in round: this seat approved before, and the proposal is unchanged, so approve again.
			if ((v.round ?? 0) > 0 && v.approvedEver?.has(me) && !v.commits.some((c) => c.seat === me) && !this.signer.nonces[rk]) {
				await this.commit(v).catch((e) => console.error("re-approving in a new round failed", { id: v.id, error: (e as Error).message }));
				continue; // the next pass sees the new approval
			}

			const signed = signIfChosen(this.signer, key, v, me, threshold, checked.spend.message);
			if (signed.write) {
				// Save the share with the nonces' removal, so a failed publish never loses it.
				await this.setSigner({ ...signed.state, pendingShares: { ...signed.state.pendingShares, [rk]: signed.write } });
			} else if (signed.state !== this.signer) {
				await this.setSigner(signed.state);
			}
			for (const [k, pending] of Object.entries(this.signer.pendingShares ?? {})) {
				if (k !== v.id && !k.startsWith(`${v.id}/`)) continue;
				await this.session.write(pending.path, pending.body as Parameters<SetupSession["write"]>[1]);
				const { [k]: _done, ...rest } = this.signer.pendingShares!;
				await this.setSigner({ ...this.signer, pendingShares: rest });
			}

			// A quiet member: the set is fixed but a share is missing. After a while, any member opens a new round.
			const set = signingSet(v, threshold);
			const missing = !!set && !set.every((s) => v.shares.has(s));
			if (this.stalledFor(`round:${rk}`, missing && (v.round ?? 0) < MAX_ROUNDS && v.approvedEver!.has(me))) {
				this.stalledSince.delete(`round:${rk}`);
				await this.session.write(ownSlot(key, `spend/${v.id}/round/${(v.round ?? 0) + 1}/${me}`), { after: set });
				this.notes.set(v.id, `Seat ${set!.filter((s) => !v.shares.has(s)).join(", ")} did not sign in time; asking the others to sign instead.`);
				continue;
			}
			if (missing && this.notes.get(v.id) === undefined) st.note = `Waiting for seat ${set!.filter((s) => !v.shares.has(s)).join(", ")} to sign.`;
			// Fully signed but the proposer's device has not sent it: after a while any member sends (the pool applies it once).
			const signedAll = !!set && !missing;
			const sender = st.mine || this.stalledFor(`send:${v.id}`, signedAll && !st.mine);

			const waitingToRetry = (this.retry.get(v.id)?.at ?? 0) > this.now();
			if (sender && !this.busy.has(v.id) && !this.refusedByPool.has(v.id) && !this.awaiting.has(v.id) && !waitingToRetry) {
				const fresh = this.views().find((x) => x.id === v.id)!;
				const sig = (() => {
					try {
						return aggregate(key, fresh, threshold, checked.spend.message);
					} catch (e) {
						st.refused = (e as Error).message;
						return undefined;
					}
				})();
				if (sig) {
					this.busy.add(v.id);
					void this.send(v.id, checked, sig)
						.catch((e) => {
							// Nothing was submitted; the next pass tries again.
							console.error("sending a proposal failed", { id: v.id, error: e });
							this.notes.set(v.id, `Could not send yet: ${(e as Error).message}. Will try again.`);
						})
						.finally(() => this.busy.delete(v.id));
				}
			}
			if (this.busy.has(v.id)) st.note = this.notes.get(v.id) ?? "Making the proof and sending…";
		}
		const isOpenNow = () => proposals.some((x) => !x.sent && !x.refused && !x.cancelled && !x.note?.startsWith("This was already"));
		const { batches, started } = await this.runBatches(proposals, isOpenNow());
		// A batch step started in this pass is open too, though it is not in `proposals` yet.
		const open = isOpenNow() || started;
		return {
			balance: this.wallet!.balance,
			received: await this.received(),
			address: formatReceiveAddress(this.ownAddress()),
			seat: me, threshold, total, ledger: this.ledger, proposals, open,
			repairs: this.repairSnapshot(threshold),
			batches,
		};
	}

	/** Messages about batches, by id; logged once each. */
	private readonly batchNotes = new Map<string, string>();
	private batchTrouble(id: string, note: string) {
		if (this.batchNotes.get(id) === note) return;
		this.batchNotes.set(id, note);
		console.error("batch step problem", { walletId: this.session.state.walletId, batch: id, note });
	}

	/**
	 * Where each batch stands, and this device's part in it: the planner proposes the next
	 * step; members who approved the batch approve a step that matches it (batch.ts).
	 */
	private async runBatches(proposals: ProposalStatus[], open: boolean): Promise<{ batches: BatchStatus[]; started: boolean }> {
		const { threshold } = this.params;
		const me = this.session.state.seat!;
		const views = this.views();
		const out: BatchStatus[] = [];
		let started = false;
		let openNow = open;
		for (const b of batchViews(this.session.docs, threshold)) {
			// Each step's proposals by the planner that match the plan, in relay order.
			// A step's proposals by the planner that match the plan, in relay order. A step is sent
			// if one of them is recorded sent or is found on the pool. A proposal is dead (certain
			// never to land) only if it is called off, expired or refused AND the pool history
			// reaches past its expiry AND it is not on the pool: a payment that landed without
			// anyone recording it must never be made again. Anything else blocks a second try.
			const stepState = async (k: number) => {
				const mine = views.filter((v) => v.proposal!.by === b.planner && matchesStep(v.proposal!.body as Proposal, b.id, k, b.items[k]!));
				let sent = false;
				let live: { v: SpendView; s: ProposalStatus } | undefined;
				for (const v of mine) {
					const s = proposals.find((x) => x.id === v.id)!;
					if (s.sent) {
						sent = true;
						break;
					}
					const ended = s.cancelled || s.expired || !!v.refused;
					const expiry = typeof v.proposal!.body.expiry === "number" ? v.proposal!.body.expiry : Number.POSITIVE_INFINITY;
					if (ended && this.history!.lastLedger <= expiry) {
						live ??= { v, s }; // the history cannot tell yet whether it landed
						continue;
					}
					if (await this.landed(v)) {
						sent = true;
						break;
					}
					if (!ended) live ??= { v, s };
				}
				return { sent, live };
			};
			let stepsSent = 0;
			while (stepsSent < b.items.length && (await stepState(stepsSent)).sent) stepsSent++;
			const done = stepsSent === b.items.length;
			const expired = !done && this.ledger > b.expiry;
			const status: BatchStatus = {
				id: b.id, by: b.planner, items: b.items, approvers: [...b.approvers], threshold,
				iApproved: b.approvers.has(me), cancelled: b.cancelled, expired, stepsSent, done,
				note: this.batchNotes.get(b.id),
			};
			out.push(status);
			if (done || b.cancelled || !this.canSign) continue;
			const { live } = await stepState(stepsSent);
			status.current = live?.v.id;
			if (b.approvers.size < threshold) continue;
			if (live) {
				if (b.approvers.has(me) && !live.s.iApproved && !live.s.refused) {
					try {
						await checkProposal(this.ctx!, live.v.proposal!.body, this.ledger);
						await this.commit(live.v);
					} catch (e) {
						this.batchTrouble(b.id, `step ${stepsSent + 1}: ${(e as Error).message}`);
					}
				}
				continue;
			}
			// Approved, but one payment at a time: say why nothing is moving.
			if (openNow && !expired && !status.note) {
				status.note = `Another payment is open: step ${stepsSent + 1} starts once it is sent, called off or expires.`;
				status.held = true;
			}
			if (me === b.planner && !openNow && !expired) {
				try {
					const item = b.items[stepsSent]!;
					const p = buildProposal(this.ctx!, intentOf(item), this.ledger, item.memo, { id: b.id, step: stepsSent });
					await checkProposal(this.ctx!, p, this.ledger);
					await this.session.write(`spend/${p.id}/proposal`, p);
					started = true;
					openNow = true; // one payment at a time, across batches too
					this.batchNotes.delete(b.id);
					await this.refresh();
					const v = this.views().find((x) => x.id === p.id);
					if (v) await this.commit(v);
					status.current = p.id;
				} catch (e) {
					this.batchTrouble(b.id, `could not start step ${stepsSent + 1}: ${(e as Error).message}`);
				}
			}
		}
		return { batches: out, started };
	}

	/** Plans a batch of 2 to 5 payments; this device then proposes each step in turn. */
	async planBatch(items: BatchItem[]): Promise<string> {
		if (!this.canSign) throw new Error("Another tab is open for this wallet. Use that tab.");
		const plan = checkPlan({ items }, this.deps.asset ?? "XLM");
		// A retry after an unclear answer must not plan (and pay) the same list twice.
		const snap = await this.tick();
		const same = snap.batches.find((b) => !b.done && !b.cancelled && !b.expired && canonical(b.items) === canonical(plan.items));
		if (same) throw new Error("this batch is already planned and still running; call it off first to plan it again");
		const total = plan.items.reduce((s, i) => s + BigInt(i.amount), 0n);
		if (total > this.wallet!.balance) throw new Error(`the batch pays ${xlm(total, this.deps.asset)} in all, more than the wallet holds (${xlm(this.wallet!.balance, this.deps.asset)})`);
		const id = bytesToHex(crypto.getRandomValues(new Uint8Array(6)));
		await this.session.writeChecked(`batch/${id}/plan`, { items: plan.items, expiry: this.ledger + BATCH_EXPIRY_LEDGERS });
		return id;
	}

	/**
	 * Moves everything to another wallet (its receive address): one payment, or a batch when
	 * the money sits in more than two notes. `left` notes need another move afterwards.
	 */
	async planMove(to: string): Promise<{ kind: "payment" | "batch"; id: string; left: number }> {
		if (!this.canSign) throw new Error("Another tab is open for this wallet. Use that tab.");
		const address = formatReceiveAddress(parseReceiveAddress(to));
		// Read the wallet first: a page that has only just opened has not read it yet.
		await this.refresh();
		if (parseReceiveAddress(address).owner === this.wallet!.address.owner) throw new Error("that is this wallet's own address");
		const theirs = parseReceiveAddress(address).asset ?? "XLM";
		if (theirs !== (this.deps.asset ?? "XLM")) throw new Error(`the new wallet holds ${theirs}; this one holds ${this.deps.asset ?? "XLM"}, so the money cannot move across privately`);
		const { steps, left } = movePlan(this.wallet!.notes.filter((n) => !n.spent).map((n) => n.amount));
		if (!steps.length) throw new Error("there is nothing to move");
		const memo = "Moving everything to the new wallet";
		if (steps.length === 1) return { kind: "payment", id: await this.propose({ kind: "pay", amount: steps[0]!, to: parseReceiveAddress(address) }, { memo }), left };
		const id = await this.planBatch(steps.map((amount, k) => ({ kind: "pay" as const, to: address, amount: amount.toString(), memo: `${memo} (${k + 1} of ${steps.length})` })));
		return { kind: "batch", id, left };
	}

	/** This member approves a batch: each step is then approved here when it matches. */
	async approveBatch(id: string) {
		if (!this.canSign) throw new Error("Another tab is open for this wallet. Use that tab.");
		await this.refresh();
		const b = batchViews(this.session.docs, this.params.threshold).find((x) => x.id === id);
		if (!b) throw new Error("no such batch");
		if (b.cancelled) throw new Error("this batch was called off");
		if (this.ledger > b.expiry) throw new Error("this batch has expired");
		const me = this.session.state.seat!;
		await this.session.writeChecked(ownSlot(signingKey(this.session.state), `batch/${id}/ok/${me}`), { at: this.ledger });
	}

	/** Calls a batch off: no further step starts (a step already being signed is cancelled as usual). */
	async cancelBatch(id: string) {
		if (!this.canSign) throw new Error("Another tab is open for this wallet. Use that tab.");
		await this.refresh();
		const b = batchViews(this.session.docs, this.params.threshold).find((x) => x.id === id);
		if (!b) throw new Error("no such batch");
		const me = this.session.state.seat!;
		await this.session.writeChecked(ownSlot(signingKey(this.session.state), `batch/${id}/cancel/${me}`), { at: this.ledger });
	}

	private repairSnapshot(threshold: number): RepairStatus[] {
		const views = repairViews(this.session.docs, threshold);
		// A problem note goes once its repair is finished or gone.
		for (const k of [...this.repairProblems.keys()]) {
			const v = views.find((x) => `${x.seat}/${x.rid}` === k);
			if (!v || v.helpers?.every((j) => v.sums.has(j))) this.repairProblems.delete(k);
		}
		return views.map((v) => ({
				seat: v.seat,
				rid: v.rid,
				name: v.request.name,
				code: repairCode(this.session.state.walletId, v.seat, v.request),
				approvers: [...v.approvers],
				helpers: v.helpers,
				done: !!v.helpers && v.helpers.every((j) => v.sums.has(j)),
				conflict: !!v.conflict,
				waitingFor: v.helpers?.filter((j) => !v.sums.has(j)),
				trouble: this.repairProblems.get(`${v.seat}/${v.rid}`),
				rejecters: [...v.rejecters],
			}));
	}

	private async send(id: string, checked: CheckedProposal, sig: { s: bigint; e: bigint }) {
		const reused = this.proofs.get(id);
		let proof = reused;
		if (!proof) {
			this.notes.set(id, "Making the proof on this device…");
			const made = await this.deps.prove(checked, sig);
			proof = made.proof;
			this.proofs.set(id, proof);
			this.notes.set(id, `Proof made in ${made.seconds.toFixed(1)} s. Sending…`);
		} else {
			this.notes.set(id, "Sending again…");
		}
		// Last look before submitting: a cancel that arrived while the proof was made wins,
		// unless a send was already tried (then it may have landed, and a retry is the safe move).
		await this.session.refresh();
		const now = this.views().find((x) => x.id === id);
		if (now?.cancelled && !now.attemptBy?.length) {
			this.proofs.delete(id);
			this.notes.delete(id);
			return;
		}
		// Recorded before the submit, so a timeout can never look like "never tried" to the others.
		const me = this.session.state.seat!;
		await this.session.write(ownSlot(signingKey(this.session.state), `spend/${id}/attempt/${me}`), { at: this.ledger });
		// A submit that throws after the attempt was recorded is an unknown outcome, never "nothing happened".
		const result = await this.deps.submit(checked, proof).catch((e: unknown) => {
			console.error("submit threw; treating the outcome as unknown", { id, seat: me, error: e });
			return { status: "unknown" as const, reason: (e as Error).message ?? "error", retryAfterSec: undefined as number | undefined };
		});
		if (result.status === "confirmed") {
			this.retry.delete(id);
			this.proofs.delete(id);
			this.notes.set(id, "Sent. Waiting to see it on the pool…");
			this.awaiting.set(id, { outputs: [...checked.spend.public.outputCommitment], tx: result.tx, sinceLedger: this.ledger });
		} else if (result.status === "failed" && reused) {
			// A reused proof may have aged out (its tree root is no longer recent): make a fresh one once.
			this.proofs.delete(id);
			this.notes.set(id, `Not accepted (${result.reason}); making a fresh proof.`);
		} else if (result.status === "failed") {
			this.refusedByPool.add(id);
			this.proofs.delete(id);
			this.notes.set(id, `Not sent: ${result.reason}`);
			// Tell the other members, so none of them sends it again as a stand-in (retried each pass until written).
			this.refusalToRecord.set(id, result.reason);
		} else {
			// Unknown: safe to try again (the pool applies a spend only once), after a growing wait.
			const last = this.retry.get(id)?.waitMs ?? 0;
			const waitMs = Math.max((result.retryAfterSec ?? 0) * 1000, Math.min(last ? last * 2 : RETRY_FIRST_MS, RETRY_MAX_MS));
			this.retry.set(id, { at: this.now() + waitMs, waitMs });
			this.notes.set(id, `No clear answer from the relayer (${result.reason}); trying again in ${Math.round(waitMs / 1000)} s.`);
		}
	}

	/** Whether a proposal's spend is on the pool (its own output is there, or its notes are spent). */
	private async landed(v: SpendView): Promise<boolean> {
		const outs = await this.ownOutputsOf(v);
		if (outs.length) return outs.every((c) => this.history!.commitments.some((x) => x.commitment === c));
		// Nothing comes back to the team: look at the notes it spends instead. They count as this
		// proposal's only if they are spent and no other sent proposal of the team used them.
		const p = v.proposal!.body;
		const real = p.inputs.map((i) => i.index).filter((i): i is number => i !== null);
		if (!real.length) return false;
		const spent = real.every((i) => this.wallet!.notes.find((n) => n.index === i)?.spent);
		const usedElsewhere = this.views().some((o) => o.id !== v.id && !!o.sent && o.proposal!.body.inputs.some((i) => i.index !== null && real.includes(i.index)));
		return spent && !usedElsewhere;
	}

	/** Forget everything this device kept for signing a proposal (it was called off). Only the signing tab. */
	private async dropSigningState(id: string) {
		if (!this.canSign) return;
		const mineKey = (k: string) => k === id || k.startsWith(`${id}/`);
		const pending = Object.keys(this.signer.pendingShares ?? {}).filter(mineKey);
		if (pending.length) {
			const rest = { ...this.signer.pendingShares };
			for (const k of pending) delete rest[k];
			await this.setSigner({ ...this.signer, pendingShares: rest });
		}
		if (Object.keys(this.signer.nonces).some(mineKey)) await this.setSigner(forgetAllRounds(this.signer, id));
	}

	/**
	 * Asks to call a proposal off. It is off once its proposer asks, or once
	 * `threshold` members do. This coordinates honest devices: it is not a
	 * lock, since members holding enough signature shares could still combine them.
	 */
	async cancel(id: string) {
		if (!this.canSign) throw new Error("Another tab is open for this wallet. Use that tab.");
		const snap = await this.tick(); // waits for a running pass, so nothing is half done
		const st = snap.proposals.find((x) => x.id === id);
		const v = this.views().find((x) => x.id === id);
		if (!v || !st) throw new Error("no such proposal");
		if (v.sent || st.sent || this.awaiting.has(id)) throw new Error("this payment was already sent");
		if (this.busy.has(id)) throw new Error("this device is sending it right now");
		if (v.attemptBy?.length || this.retry.has(id) || this.proofs.has(id)) throw new Error("a member already tried to send this payment; wait to see whether it lands");
		const me = this.session.state.seat!;
		await this.session.write(ownSlot(signingKey(this.session.state), `spend/${id}/cancel/${me}`), { at: this.ledger });
		await this.dropSigningState(id);
	}

	/** A fresh proposal for the same payment and note as an earlier one (cancelled or expired). */
	async proposeAgain(id: string): Promise<string> {
		await this.refresh();
		const p = this.views().find((x) => x.id === id)?.proposal?.body;
		if (!p) throw new Error("no such proposal");
		const amount = BigInt(p.amount);
		const intent: Intent =
			p.kind === "deposit" ? { kind: "deposit", amount } : p.kind === "pay" ? { kind: "pay", amount, to: parseReceiveAddress(p.to ?? "") } : { kind: "withdraw", amount, to: p.to ?? "" };
		return this.propose(intent, { memo: typeof p.memo === "string" ? p.memo : undefined });
	}

	/** Starts a proposal. One at a time, as the plan says. */
	async propose(intent: Intent, opts: { memo?: string; expiry?: ExpiryChoice } = {}): Promise<string> {
		if (!this.canSign) throw new Error("Another tab is open for this wallet. Use that tab.");
		checkMemo(opts.memo);
		expiryLedgers(opts.expiry ?? DEFAULT_EXPIRY);
		const snap = await this.tick();
		if (snap.open) throw new Error("Another proposal is still open. Wait until it is sent or expires.");
		const p = buildProposal(this.ctx!, intent, this.ledger, opts.memo, undefined, opts.expiry);
		await checkProposal(this.ctx!, p, this.ledger); // never ask others to approve what we would refuse
		await this.session.write(`spend/${p.id}/proposal`, p);
		return p.id;
	}

	/** Problems this device hit while helping a repair, by `<seat>/<rid>`; logged once each. */
	private readonly repairProblems = new Map<string, string>();
	private repairTrouble(seat: number, rid: string, error: string) {
		const k = `${seat}/${rid}`;
		if (this.repairProblems.get(k) === error) return;
		this.repairProblems.set(k, error);
		console.error("repair step failed", { walletId: this.session.state.walletId, seat, rid, helper: this.session.state.seat, error });
	}

	/**
	 * This member approves repairing `seat`'s lost device: only after comparing the
	 * code with that person. Approving an impostor gives them that member's share.
	 */
	async approveRepair(seat: number, rid: string) {
		if (!this.canSign) throw new Error("Another tab is open for this wallet. Use that tab.");
		const me = this.session.state.seat!;
		if (seat === me) throw new Error("a member cannot approve repairing their own seat");
		await this.session.refresh();
		const v = repairViews(this.session.docs, this.session.state.params!.threshold).find((x) => x.seat === seat && x.rid === rid);
		if (!v) throw new Error("no such repair request");
		if (v.helpers) throw new Error("this repair already has enough approvals");
		if (v.conflict) throw new Error("there is more than one request for this seat; ask the member which code is theirs and start over");
		await this.session.writeChecked(`repair/${seat}/${rid}/approve/${me}`, { rid });
	}

	/**
	 * This member says a repair request is not the person's (the code did not match, or
	 * nobody holds it any more). Enough of these and it can never complete, which also
	 * clears a conflict with the real request.
	 */
	async rejectRepair(seat: number, rid: string) {
		if (!this.canSign) throw new Error("Another tab is open for this wallet. Use that tab.");
		const me = this.session.state.seat!;
		if (seat === me) throw new Error("a member cannot reject a repair of their own seat");
		await this.session.refresh();
		const v = repairViews(this.session.docs, this.session.state.params!.threshold).find((x) => x.seat === seat && x.rid === rid);
		if (!v) throw new Error("no such repair request");
		if (v.helpers) throw new Error("this repair already has enough approvals");
		await this.session.writeChecked(`repair/${seat}/${rid}/reject/${me}`, { rid });
	}

	/** This member approves: only after this device's own check passed. */
	async approve(id: string) {
		if (!this.canSign) throw new Error("Another tab is open for this wallet. Use that tab.");
		await this.refresh();
		const v = this.views().find((x) => x.id === id);
		if (!v) throw new Error("no such proposal");
		if (v.cancelled) throw new Error("this payment was cancelled");
		await checkProposal(this.ctx!, v.proposal!.body, this.ledger);
		await this.commit(v);
	}
}

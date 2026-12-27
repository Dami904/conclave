// Batch payments: the team approves a list of 2 to 5 payments once.
//
//   batch/<bid>/plan                  { items, expiry } by the planner
//   batch/<bid>/ok/<seat>/<tag>       a member approves the batch
//   batch/<bid>/cancel/<seat>/<tag>   a member calls it off (the planner alone, or `threshold` members)
//
// The pool spends two notes per payment, so a batch runs as ordinary proposals one after
// another, each carrying { batch: { id, step } }. Only the planner's device proposes the
// steps. A member who approved the batch approves a step by itself only when all of these hold:
//   - the planner proposed it;
//   - it matches item `step` exactly (kind, recipient, amount, note);
//   - every earlier step is sent;
//   - no earlier proposal for the same step can still land.
// So each item is paid at most once. A member's own device still checks every step as it
// would any proposal (enough money, the team's own notes), and each step is FROST-signed
// as usual: approving the batch does not hand anyone a signature.
import { StrKey } from "@stellar/stellar-sdk";
import { formatReceiveAddress, parseReceiveAddress } from "./noteBox";
import { EXPIRY_LEDGERS, type Intent, type Proposal, checkMemo } from "./proposal";
import type { Doc } from "./setup";
import type { AssetCode } from "./assets";

export const MAX_BATCH = 5;
/** A batch may take this long to finish: about 3 days of 5-second ledgers. */
export const BATCH_EXPIRY_LEDGERS = 3 * EXPIRY_LEDGERS;

export interface BatchItem {
	kind: "pay" | "withdraw";
	/** pay: a Conclave receive address; withdraw: a Stellar account (G...). */
	to: string;
	/** Stroops, as a decimal string. */
	amount: string;
	memo?: string;
}

export interface BatchPlan {
	items: BatchItem[];
	expiry?: number;
}

/** `asset`, when given: every private payment in the plan must be to an address for that asset (the wallet's). */
export function checkPlan(plan: unknown, asset?: AssetCode): { items: BatchItem[] } {
	const items = (plan as BatchPlan)?.items;
	if (!Array.isArray(items) || items.length < 2 || items.length > MAX_BATCH) throw new Error(`a batch has 2 to ${MAX_BATCH} payments`);
	return {
		items: items.map((x, k): BatchItem => {
			const i = x as BatchItem;
			if (i?.kind !== "pay" && i?.kind !== "withdraw") throw new Error(`payment ${k + 1}: a batch pays members of other wallets or Stellar accounts`);
			if (typeof i.amount !== "string" || !/^\d{1,19}$/.test(i.amount) || BigInt(i.amount) <= 0n) throw new Error(`payment ${k + 1}: the amount must be more than zero`);
			// Kept in one canonical form: steps are matched against it exactly.
			const raw = String(i.to).trim();
			if (i.kind === "withdraw" && !StrKey.isValidEd25519PublicKey(raw)) throw new Error(`payment ${k + 1}: cash out needs a Stellar account address (G...)`);
			const to = i.kind === "pay" ? formatReceiveAddress(parseReceiveAddress(raw)) : raw;
			if (asset && i.kind === "pay") {
				const theirs = parseReceiveAddress(to).asset ?? "XLM";
				if (theirs !== asset) throw new Error(`payment ${k + 1}: this address receives ${theirs}; this wallet holds ${asset}`);
			}
			const memo = checkMemo(i.memo);
			return { kind: i.kind, to, amount: i.amount, ...(memo ? { memo } : {}) };
		}),
	};
}

export const intentOf = (i: BatchItem): Intent =>
	i.kind === "pay" ? { kind: "pay", amount: BigInt(i.amount), to: parseReceiveAddress(i.to) } : { kind: "withdraw", amount: BigInt(i.amount), to: i.to };

/** True if proposal `p` is exactly item `k` of batch `bid`. */
export function matchesStep(p: Proposal & { batch?: { id?: unknown; step?: unknown } }, bid: string, k: number, item: BatchItem): boolean {
	return (
		p.batch?.id === bid &&
		p.batch?.step === k &&
		p.kind === item.kind &&
		p.amount === item.amount &&
		p.to === item.to &&
		(p.memo ?? undefined) === (item.memo ?? undefined)
	);
}

export interface BatchView {
	id: string;
	planner: number;
	items: BatchItem[];
	expiry: number;
	approvers: Set<number>;
	cancelBy: Set<number>;
	cancelled: boolean;
}

const PLAN = /^batch\/([0-9a-f]{12})\/plan$/;
const VOTE = /^batch\/([0-9a-f]{12})\/(ok|cancel)\/([1-9]\d?)(\/[0-9a-f]{16})?$/;

export function batchViews(docs: readonly Doc[], threshold: number): BatchView[] {
	const views = new Map<string, BatchView>();
	for (const d of docs) {
		const m = PLAN.exec(d.path);
		if (!m || views.has(m[1]!)) continue;
		try {
			const { items } = checkPlan(d.body);
			const expiry = Number((d.body as BatchPlan).expiry);
			if (!Number.isInteger(expiry)) continue;
			views.set(m[1]!, { id: m[1]!, planner: d.by, items, expiry, approvers: new Set([d.by]), cancelBy: new Set(), cancelled: false });
		} catch {
			// not a valid plan: skipped (the planner's own device refused to write it)
		}
	}
	for (const d of docs) {
		const m = VOTE.exec(d.path);
		const v = m && views.get(m[1]!);
		if (!v || Number(m[3]) !== d.by) continue;
		(m[2] === "ok" ? v.approvers : v.cancelBy).add(d.by);
	}
	for (const v of views.values()) v.cancelled = v.cancelBy.has(v.planner) || v.cancelBy.size >= threshold;
	return [...views.values()];
}

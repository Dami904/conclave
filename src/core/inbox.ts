// The approvals inbox: open payments read straight from the relay, without the
// pool. What it shows is the proposer's claim, so it decides nothing: the wallet
// page checks each payment on this device before anyone can approve it.
import { spendViews } from "./approval";
import type { Intent } from "./proposal";
import type { Doc } from "./setup";

export interface InboxItem {
	id: string;
	by: number;
	/** As the proposer wrote it; undefined when a field is not what it should be. */
	kind?: Intent["kind"];
	amount?: bigint;
	to?: string;
	memo?: string;
	approvals: number[];
	threshold: number;
	expiry: number;
	/** None of this device's seats approved yet, and more approvals are needed. */
	needsMe: boolean;
}

const KINDS: readonly Intent["kind"][] = ["deposit", "pay", "withdraw"];

/** Payments not yet sent, cancelled, refused or expired, newest last. */
export function openPayments(docs: readonly Doc[], threshold: number, mySeats: readonly number[], ledger: number): InboxItem[] {
	const out: InboxItem[] = [];
	for (const v of spendViews([...docs], threshold)) {
		const p = v.proposal!.body as unknown as Record<string, unknown>;
		const expiry = typeof p.expiry === "number" ? p.expiry : 0;
		// "Sent" counts from the proposer or an approver, as on the wallet page; anyone else's word is ignored here.
		const sent = v.sent && (v.sent.by === v.proposal!.by || !!v.approvedEver?.has(v.sent.by));
		if (sent || v.cancelled || v.refused || ledger > expiry) continue;
		const approvals = [...(v.approvedEver ?? [])];
		const amount = typeof p.amount === "string" && /^\d{1,20}$/.test(p.amount) ? BigInt(p.amount) : undefined;
		out.push({
			id: v.id,
			by: v.proposal!.by,
			kind: KINDS.find((k) => k === p.kind),
			amount,
			to: typeof p.to === "string" ? p.to.slice(0, 200) : undefined,
			memo: typeof p.memo === "string" ? p.memo.slice(0, 280) : undefined,
			approvals,
			threshold,
			expiry,
			needsMe: approvals.length < threshold && !mySeats.some((s) => approvals.includes(s)),
		});
	}
	return out;
}

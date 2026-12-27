// Rebuilds the pool's history from its contract events:
//   new_commitment_event: topics [name, commitment], data { index, encrypted_output }
//   new_nullifier_event:  topics [name, nullifier]
// RPC keeps events for about 7 days, so callers also keep their own copy
// (`PoolHistory` is plain JSON-serialisable) and only fetch what is new.
import { type rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";

export interface CommitmentRecord { index: number; commitment: bigint; encryptedOutput: Uint8Array; ledger: number }
export interface PoolHistory { commitments: CommitmentRecord[]; nullifiers: bigint[]; cursor?: string; lastLedger: number }

export const emptyHistory = (startLedger: number): PoolHistory => ({ commitments: [], nullifiers: [], lastLedger: startLedger });

type RawEvent = { topic: xdr.ScVal[]; value: xdr.ScVal; ledger: number };

/** Applies events in order. Throws if a commitment's index does not continue the sequence (a gap or reorder). */
export function applyEvents(history: PoolHistory, events: RawEvent[]): PoolHistory {
	const out: PoolHistory = { ...history, commitments: [...history.commitments], nullifiers: [...history.nullifiers] };
	for (const ev of events) {
		const name = scValToNative(ev.topic[0]!) as string;
		if (name === "new_commitment_event") {
			const commitment = BigInt(scValToNative(ev.topic[1]!) as bigint);
			const data = scValToNative(ev.value) as { index: number; encrypted_output: Uint8Array };
			if (out.commitments.some((c) => c.index === data.index && c.commitment === commitment)) continue; // seen
			if (data.index !== out.commitments.length) {
				throw new Error(`commitment index ${data.index} does not follow ${out.commitments.length - 1}: history has a gap`);
			}
			out.commitments.push({ index: data.index, commitment, encryptedOutput: new Uint8Array(data.encrypted_output), ledger: ev.ledger });
		} else if (name === "new_nullifier_event") {
			const n = BigInt(scValToNative(ev.topic[1]!) as bigint);
			if (!out.nullifiers.includes(n)) out.nullifiers.push(n);
		}
		out.lastLedger = Math.max(out.lastLedger, ev.ledger);
	}
	return out;
}

/** Fetches every event after `history` from RPC, page by page. */
export async function syncHistory(server: rpc.Server, pool: string, history: PoolHistory): Promise<PoolHistory> {
	let h = history;
	for (let page = 0; page < 1000; page++) {
		const req = h.cursor
			? { cursor: h.cursor, filters: [{ type: "contract" as const, contractIds: [pool] }], limit: 200 }
			: { startLedger: h.lastLedger, filters: [{ type: "contract" as const, contractIds: [pool] }], limit: 200 };
		const res = await server.getEvents(req);
		h = applyEvents(h, res.events.map((e) => ({ topic: e.topic, value: e.value, ledger: e.ledger })));
		h = { ...h, cursor: res.cursor };
		if (res.events.length < 200) return h;
	}
	throw new Error("too many event pages");
}

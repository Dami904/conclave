// Pool history as plain JSON (hex strings), for the device cache and the
// history mirror. The data is public; devices verify it against the pool.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { PoolHistory } from "./history";

export interface HistoryJson {
	commitments: { index: number; commitment: string; encryptedOutput: string; ledger: number }[];
	nullifiers: string[];
	lastLedger: number;
	cursor?: string;
}

const HEX = /^[0-9a-f]*$/;
const big = (h: string) => {
	if (!HEX.test(h) || h.length === 0 || h.length > 64) throw new Error("bad hex number in history");
	return BigInt(`0x${h}`);
};

export function historyToJson(h: PoolHistory, fromIndex = 0): HistoryJson {
	return {
		commitments: h.commitments.slice(fromIndex).map((c) => ({ index: c.index, commitment: c.commitment.toString(16), encryptedOutput: bytesToHex(c.encryptedOutput), ledger: c.ledger })),
		nullifiers: h.nullifiers.map((n) => n.toString(16)),
		lastLedger: h.lastLedger,
		cursor: h.cursor,
	};
}

/**
 * The largest box a history copy accepts: whatever one transaction's events can carry (16,384 bytes on testnet,
 * `tx_max_contract_events_size_bytes`). Not the note size: anyone can post an odd box to the pool, and one such box
 * must not make the whole copy unreadable. Today's notes are BOX_BYTES (1,680 bytes).
 */
const MAX_OUTPUT_HEX = 2 * 16_384;

export function historyFromJson(j: HistoryJson): PoolHistory {
	return {
		commitments: j.commitments.map((c) => {
			if (!HEX.test(c.encryptedOutput) || c.encryptedOutput.length > MAX_OUTPUT_HEX) throw new Error("bad encrypted output in history");
			return { index: c.index, commitment: big(c.commitment), encryptedOutput: hexToBytes(c.encryptedOutput), ledger: c.ledger };
		}),
		nullifiers: j.nullifiers.map(big),
		lastLedger: j.lastLedger,
		cursor: j.cursor,
	};
}

/**
 * Adds a later part of the history (from a mirror) to what a device already
 * has. Commitments must continue the sequence exactly; a part that disagrees
 * with what the device holds is refused.
 */
export function extendHistory(h: PoolHistory, more: PoolHistory): PoolHistory {
	const commitments = [...h.commitments];
	for (const c of more.commitments) {
		const have = commitments[c.index];
		if (have) {
			if (have.commitment !== c.commitment) throw new Error(`history copy disagrees at commitment ${c.index}`);
			continue;
		}
		if (c.index !== commitments.length) throw new Error(`history copy has a gap at commitment ${commitments.length}`);
		commitments.push(c);
	}
	const seen = new Set(h.nullifiers);
	const nullifiers = [...h.nullifiers, ...more.nullifiers.filter((n) => !seen.has(n))];
	// The RPC cursor belongs to the device's own reads; a mirror's is not reused.
	return { commitments, nullifiers, lastLedger: Math.max(h.lastLedger, more.lastLedger), cursor: more.lastLedger > h.lastLedger ? undefined : h.cursor };
}

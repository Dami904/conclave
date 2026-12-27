// Moving a wallet's money to another wallet (to change who is in it: a new wallet with
// the new members, then this). The note picker takes the two largest notes for an amount
// equal to their sum, so paying that sum spends both whole, with no change left behind.
import { MAX_BATCH } from "./batch";

/** Amounts to pay, one step each, and how many notes are left for another move. */
export function movePlan(noteAmounts: readonly bigint[]): { steps: bigint[]; left: number } {
	const notes = noteAmounts.filter((a) => a > 0n).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
	const steps: bigint[] = [];
	let k = 0;
	for (; k < notes.length && steps.length < MAX_BATCH; k += 2) steps.push(notes[k]! + (notes[k + 1] ?? 0n));
	return { steps, left: notes.length - Math.min(k, notes.length) };
}

// A team's view of the pool: which notes are its own, which are spent, and
// the balance. Everything is computed on the device from the pool's public
// history plus the team's view key; nothing is asked of a server.
import type { PoolHistory } from "./history";
import { PoolTree } from "./merkle";
import { type ReceiveAddress, openNote, viewEncryptionKey } from "./noteBox";
import { type NoteHasher, type TeamPublic, owner } from "./spend";

export interface OwnedNote {
	index: number;
	commitment: bigint;
	amount: bigint;
	blinding: bigint;
	nullifier: bigint;
	spent: boolean;
}

export interface WalletView {
	owner: bigint;
	address: ReceiveAddress;
	notes: OwnedNote[];
	balance: bigint;
	tree: PoolTree;
}

export async function teamAddress(hasher: NoteHasher, team: TeamPublic): Promise<ReceiveAddress> {
	return { owner: await owner(hasher, team), encKey: viewEncryptionKey(team.viewKey).publicKey };
}

/**
 * Finds the team's notes in the pool history. A note counts only if the
 * commitment rebuilt from its decrypted contents is the one on chain, so a
 * box that merely decrypts (or lies about its amount) is ignored.
 */
export async function scanWallet(hasher: NoteHasher & { compress(l: bigint, r: bigint): Promise<bigint> }, team: TeamPublic, history: PoolHistory): Promise<WalletView> {
	const address = await teamAddress(hasher, team);
	const view = viewEncryptionKey(team.viewKey);
	const spent = new Set(history.nullifiers);
	const notes: OwnedNote[] = [];
	for (const c of history.commitments) {
		const opened = openNote(view, address.owner, c.encryptedOutput);
		if (!opened || opened.amount === 0n) continue;
		if ((await hasher.output(opened.amount, address.owner, opened.blinding)) !== c.commitment) continue;
		// The nullifier depends on the note and its leaf index, not on the path.
		const n = await hasher.note({ ...team, amount: opened.amount, blinding: opened.blinding, pathIndex: c.index, pathElements: Array(hasher.levels).fill(0n) });
		notes.push({ index: c.index, commitment: c.commitment, ...opened, nullifier: n.nullifier, spent: spent.has(n.nullifier) });
	}
	const tree = await PoolTree.create(hasher.levels, hasher.compress);
	for (let i = 0; i + 1 < history.commitments.length; i += 2) {
		await tree.insertPair(history.commitments[i]!.commitment, history.commitments[i + 1]!.commitment);
	}
	return { owner: address.owner, address, notes, balance: notes.filter((n) => !n.spent).reduce((s, n) => s + n.amount, 0n), tree };
}

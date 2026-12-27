// The team's shared address book (optional; each device's own book stays the default).
//
//   book/<seat>/<n>   { op: "add", name, address } or { op: "remove", address }
//
// Entries live in the wallet's sealed documents, signed by the member who wrote them.
// Changes apply in relay order (a later add of the same address renames it). Every
// device checks each entry as it would its own contacts. The book is small on purpose:
// the wallet's mailbox also holds its payments.
import { type Contact, checkContact } from "./contacts";
import type { Doc } from "./setup";

export const MAX_SHARED = 200;
/** Changes the book may write in all, so it never crowds out payments in the mailbox. */
export const MAX_BOOK_DOCS = 300;

export interface SharedContact extends Contact {
	/** The member who last set it. */
	by: number;
}

/** The minimum of a SetupSession this needs. */
export interface BookSession {
	readonly docs: readonly Doc[];
	readonly state: { seat?: number };
	refresh(): Promise<void>;
	writeChecked(path: string, body: unknown, opts?: { anyOfMine?: boolean }): Promise<unknown>;
}

const PATH = /^book\/([1-9]\d?)\/(\d{1,4})$/;

export function sharedBook(docs: readonly Doc[]): SharedContact[] {
	const book = new Map<string, SharedContact>();
	for (const d of docs) {
		const m = PATH.exec(d.path);
		if (!m || Number(m[1]) !== d.by) continue;
		const b = d.body as { op?: unknown; name?: unknown; address?: unknown };
		try {
			if (b?.op === "add") {
				const c = checkContact(b.name, b.address);
				if (!book.has(c.address) && book.size >= MAX_SHARED) continue;
				book.set(c.address, { ...c, by: d.by });
			} else if (b?.op === "remove" && typeof b.address === "string") {
				book.delete(b.address);
			}
		} catch {
			// not a valid entry: skipped (its writer's device refused to write it anyway)
		}
	}
	return [...book.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function writeOp(s: BookSession, body: unknown) {
	const me = s.state.seat;
	if (me === undefined) throw new Error("no seat yet");
	await s.refresh();
	const mine = s.docs.filter((d) => PATH.exec(d.path)?.[1] === String(me));
	if (s.docs.filter((d) => d.path.startsWith("book/")).length >= MAX_BOOK_DOCS) throw new Error("the team's address book has used all its space");
	let n = mine.length;
	for (let tries = 0; tries < 8; tries++, n++) {
		try {
			await s.writeChecked(`book/${me}/${n}`, body);
			return;
		} catch (e) {
			if (!/someone else's/.test((e as Error).message)) throw e;
			// that slot holds another document (squatted, or our other device's change): take the next
		}
	}
	throw new Error("could not find a free place in the team's address book");
}

export async function shareContact(s: BookSession, entry: { name: string; address: string }) {
	const c = checkContact(entry.name, entry.address);
	const now = sharedBook(s.docs);
	if (!now.some((x) => x.address === c.address) && now.length >= MAX_SHARED) throw new Error(`the team's address book holds at most ${MAX_SHARED} entries`);
	await writeOp(s, { op: "add", name: c.name, address: c.address });
}

export async function removeShared(s: BookSession, address: string) {
	await writeOp(s, { op: "remove", address });
}

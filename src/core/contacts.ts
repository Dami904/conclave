// The address book: names this device gives to addresses it pays. It stays on
// this device (never on the relay, never on chain), so a name is only a label for
// the person who typed it; the address is what every member checks.
import { StrKey } from "@stellar/stellar-sdk";
import { formatReceiveAddress, parseReceiveAddress } from "./noteBox";

export interface Contact {
	name: string;
	/** A Conclave receive address (pay privately) or a Stellar account (cash out). */
	address: string;
	kind: "pay" | "withdraw";
}

export const MAX_CONTACT_NAME = 40;
export const MAX_CONTACTS = 500;

/** Checks a name and an address, and works out which kind of payment the address takes. */
export function checkContact(name: unknown, address: unknown): Contact {
	const n = typeof name === "string" ? name.trim() : "";
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
	if (!n || [...n].length > MAX_CONTACT_NAME || /[\u0000-\u001f\u007f]/.test(n)) throw new Error(`give the contact a name of 1 to ${MAX_CONTACT_NAME} characters`);
	const a = typeof address === "string" ? address.trim() : "";
	try {
		return { name: n, address: formatReceiveAddress(parseReceiveAddress(a)), kind: "pay" };
	} catch {
		// not a receive address: try a Stellar account
	}
	if (StrKey.isValidEd25519PublicKey(a)) return { name: n, address: a, kind: "withdraw" };
	throw new Error("the address must be a Conclave receive address (conclave2.…) or a Stellar account (G…)");
}

export function addContact(list: readonly Contact[], c: Contact): Contact[] {
	if (list.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) throw new Error(`a contact named ${c.name} is already saved`);
	const same = list.find((x) => x.address === c.address);
	if (same) throw new Error(`this address is already saved as ${same.name}`);
	if (list.length >= MAX_CONTACTS) throw new Error(`the address book holds at most ${MAX_CONTACTS} contacts`);
	return [...list, c].sort((x, y) => x.name.localeCompare(y.name));
}

export const removeContact = (list: readonly Contact[], address: string): Contact[] => list.filter((c) => c.address !== address);

export const nameFor = (list: readonly Contact[], address: string | undefined): string | undefined => (address ? list.find((c) => c.address === address)?.name : undefined);

/** Reads a stored list, keeping only entries that still check out. */
export function parseContacts(raw: string | null): Contact[] {
	let data: unknown;
	try {
		data = JSON.parse(raw ?? "[]");
	} catch {
		return [];
	}
	if (!Array.isArray(data)) return [];
	let out: Contact[] = [];
	for (const item of data.slice(0, MAX_CONTACTS)) {
		try {
			const o = item as { name?: unknown; address?: unknown };
			out = addContact(out, checkContact(o?.name, o?.address));
		} catch {
			// skip it
		}
	}
	return out;
}

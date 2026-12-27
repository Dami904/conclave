// This device's address book, in localStorage next to its wallets (per `?device=`).
// Names never leave this browser.
import { type Contact, addContact, checkContact, parseContacts, removeContact } from "../../src/core/contacts";
import { readSecure, writeSecure } from "./vault";
import { device } from "./wallets";

const key = () => `conclave${device() ? `:${device()}` : ""}:contacts`;
const listeners = new Set<() => void>();

export function loadContacts(): Contact[] {
	try {
		return parseContacts(JSON.stringify(readSecure<unknown>(key()) ?? []));
	} catch {
		return []; // locked
	}
}

function store(list: Contact[]) {
	writeSecure(key(), list);
	for (const f of listeners) f();
}

/** Adds a contact; throws a message for the page when the name or address is not right. */
export function saveContact(name: string, address: string): Contact {
	const c = checkContact(name, address);
	store(addContact(loadContacts(), c));
	return c;
}

export const deleteContact = (address: string) => store(removeContact(loadContacts(), address));

/** Calls `f` when this tab changes the book, or another tab does. */
export function onContacts(f: () => void): () => void {
	listeners.add(f);
	const other = (e: StorageEvent) => e.key === key() && f();
	window.addEventListener("storage", other);
	return () => {
		listeners.delete(f);
		window.removeEventListener("storage", other);
	};
}

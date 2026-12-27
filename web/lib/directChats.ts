// The direct chats this device is in, sealed by the device lock next to its wallets.
// A list that cannot be read is never overwritten: that would drop every chat's keys.
import type { SavedChat } from "../../src/core/directChat";
import { LockedError, readSecure, writeSecure } from "./vault";
import { device } from "./wallets";

const key = () => `conclave${device() ? `:${device()}` : ""}:chats`;

function valid(x: unknown): x is SavedChat {
	const c = x as SavedChat;
	return !!c && /^[0-9a-f]{32}$/.test(c.id) && /^[0-9a-f]{64}$/.test(c.secret) && (c.seat === 1 || c.seat === 2) && /^[0-9a-f]{64}$/.test(c.signSecret) && typeof c.myName === "string";
}

/** The stored list exactly, or throws (locked, or damaged: never guess). */
function readAll(): SavedChat[] {
	const list = readSecure<unknown>(key()) ?? [];
	if (!Array.isArray(list) || !list.every(valid)) {
		console.error("the saved chats could not be read", { key: key() });
		throw new Error("this device's saved chats are damaged; nothing was changed");
	}
	return list;
}

/** For showing: an empty list while locked; damage is logged by readAll. */
export function loadChats(): SavedChat[] {
	try {
		return readAll();
	} catch (e) {
		if (!(e instanceof LockedError)) console.error("loading chats failed", e);
		return [];
	}
}

export function saveChat(c: SavedChat) {
	writeSecure(key(), [...readAll().filter((x) => x.id !== c.id), c]);
}

export const forgetChat = (id: string) => writeSecure(key(), readAll().filter((x) => x.id !== id));

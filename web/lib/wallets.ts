// This device's saved wallets, in localStorage. With the device lock set up
// (web/lib/vault.ts) every entry, key share included, is sealed; only a Play alone
// wallet on a device without a lock stays plain. Browser only.
import type { SignerState } from "../../src/core/approval";
import type { SetupState } from "../../src/core/setup";
import { isLocked, readSecure, writeSecure } from "./vault";

export interface Saved {
	secret: string;
	state: SetupState;
	signer?: SignerState;
	/** Play alone (demo only): every other member's device state, kept in this browser too. */
	alone?: { state: SetupState; signer?: SignerState }[];
}

/** `?device=<name>` keeps a separate set of wallets, so two tabs on one computer can act as two devices. */
export const device = () => new URLSearchParams(location.search).get("device")?.replace(/[^a-z0-9]/gi, "").slice(0, 12) ?? "";
const prefix = () => `conclave${device() ? `:${device()}` : ""}:wallet:`;
const key = (id: string) => `${prefix()}${id}`;

export const relayUrl = () => location.origin;

export const load = (id: string): Saved | undefined => readSecure<Saved>(key(id));

export const save = (id: string, s: Saved) => writeSecure(key(id), s);

/**
 * Changes a saved wallet in place, and reports whether it did. A wallet no longer on this
 * device is never written back: a check still running when it was removed must not recreate it.
 */
export function updateWallet(id: string, change: (cur: Saved) => Saved): boolean {
	const cur = load(id);
	if (!cur) return false;
	save(id, change(cur));
	return true;
}

/** Puts a wallet from a backup file on this device; never over one that is already here. */
export function restoreWallet(id: string, s: Saved) {
	if (localStorage.getItem(key(id)) !== null) throw new Error("this wallet is already on this device");
	save(id, s);
}

/**
 * Removes a Play alone wallet from this device, with its draft and guide flag. A real
 * wallet is refused: its key share exists only here, and removing it could lose the money.
 */
export function forgetDemoWallet(id: string) {
	if (!load(id)?.alone) throw new Error("only a demo wallet can be removed from this device");
	const dev = device() ? `:${device()}` : "";
	for (const k of [key(id), `conclave${dev}:draft:${id}`, `conclave${dev}:repair:${id}`, `conclave:guide-hidden:${id}`]) localStorage.removeItem(k);
}

/** The wallets this tab can read (none of the sealed ones while the device is locked). */
export function savedWallets(): { id: string; saved: Saved }[] {
	const p = prefix();
	const keys = Object.keys(localStorage).filter((k) => k.startsWith(p));
	if (isLocked()) return [];
	const all = keys.map((k) => ({ id: k.slice(p.length), saved: readSecure<Saved>(k) }));
	// A damaged entry (no secret or no setup state) is logged and left out, so one bad entry cannot break every list.
	return all.filter((w): w is { id: string; saved: Saved } => {
		const ok = !!w.saved?.secret && !!w.saved.state;
		if (!ok) console.error("a saved wallet entry is damaged and was skipped", { wallet: w.id });
		return ok;
	});
}

/** How many wallets this device keeps (readable or not). */
export const walletCount = () => Object.keys(localStorage).filter((k) => k.startsWith(prefix())).length;

// This device's lock. Once set up, everything Conclave keeps in this browser for
// its wallets (key shares included) is sealed with a data key that exists only in
// this tab's memory after unlocking; closing or reloading the tab locks it again.
// Without a lock (only Play alone, on testnet) entries stay plain JSON.
import { type VaultHeader, addPasskey, addPassphrase, newVault, openJson, parseVault, sealJson, unlockWithPasskey, unlockWithPassphrase } from "../../src/core/vault";
import { createPrfPasskey, getPrf } from "./passkey";

const dev = () => new URLSearchParams(location.search).get("device")?.replace(/[^a-z0-9]/gi, "").slice(0, 12) ?? "";
const base = () => `conclave${dev() ? `:${dev()}` : ""}:`;
const VAULT = () => `${base()}vault`;

let dataKey: Uint8Array | undefined;
const listeners = new Set<() => void>();
const changed = () => {
	for (const f of listeners) f();
};

export const vaultHeader = (): VaultHeader | undefined => parseVault(localStorage.getItem(VAULT()));
export const hasVault = () => !!vaultHeader();
export const isUnlocked = () => !!dataKey;
/** Locked: there is a lock and this tab has not opened it. */
export const isLocked = () => hasVault() && !dataKey;

export class LockedError extends Error {
	constructor() {
		super("this device is locked: unlock it first");
	}
}

/** Reads a value this device keeps for its wallets (sealed or, without a lock, plain). */
export function readSecure<T>(key: string): T | undefined {
	const raw = localStorage.getItem(key);
	if (raw === null) return undefined;
	if (raw.startsWith("v1.")) {
		if (!dataKey) throw new LockedError();
		return openJson<T>(dataKey, raw, key);
	}
	return JSON.parse(raw) as T;
}

export function writeSecure(key: string, value: unknown) {
	if (hasVault()) {
		if (!dataKey) throw new LockedError();
		localStorage.setItem(key, sealJson(dataKey, value, key));
	} else {
		localStorage.setItem(key, JSON.stringify(value));
	}
}

/** Every key this device keeps for its wallets (not the lock itself). */
const ownKeys = () => Object.keys(localStorage).filter((k) => k.startsWith(base()) && k !== VAULT() && (k.startsWith(`${base()}wallet:`) || k.startsWith(`${base()}repair:`) || k.startsWith(`${base()}draft:`) || k === `${base()}contacts` || k === `${base()}chats`));

/** Seals whatever is still plain (after the lock is set up). */
function sealEverything() {
	for (const k of ownKeys()) {
		const raw = localStorage.getItem(k);
		if (raw && !raw.startsWith("v1.")) localStorage.setItem(k, sealJson(dataKey!, JSON.parse(raw), k));
	}
}

function store(header: VaultHeader, dk: Uint8Array) {
	dataKey = dk;
	localStorage.setItem(VAULT(), JSON.stringify(header));
	sealEverything();
	changed();
}

/** Sets or changes the passphrase (sets up the lock if there is none). Must be unlocked if a lock exists. */
/**
 * Before starting a new lock: a lock record that does not parse, or entries already sealed,
 * mean a lock exists but is damaged. A new data key would make those entries unreadable
 * for good, so refuse and change nothing.
 */
function checkNoDamagedLock() {
	const raw = localStorage.getItem(VAULT());
	const sealed = Object.keys(localStorage).some((k) => k.startsWith(base()) && localStorage.getItem(k)?.startsWith("v1."));
	if (raw !== null || sealed) {
		console.error("device lock record is damaged", { hasRecord: raw !== null, sealedEntries: sealed });
		throw new Error("This device's lock record is damaged, so a new lock cannot be set up without losing the sealed wallets. Nothing was changed.");
	}
}

export async function setPassphrase(pass: string) {
	const h = vaultHeader();
	if (h && !dataKey) throw new LockedError();
	if (!h) checkNoDamagedLock();
	const r = await addPassphrase(h ?? newVault(), dataKey, pass);
	store(r.header, r.dataKey);
}

/** Adds a passkey that can unlock this device (sets up the lock if there is none). */
export async function addDevicePasskey() {
	const h = vaultHeader();
	if (h && !dataKey) throw new LockedError();
	if (!h) checkNoDamagedLock();
	const { credentialId, prfSalt, prf } = await createPrfPasskey();
	const r = addPasskey(h ?? newVault(), dataKey, credentialId, prfSalt, prf);
	store(r.header, r.dataKey);
}

export async function unlockPassphrase(pass: string) {
	const h = vaultHeader();
	if (!h) throw new Error("this device has no lock");
	dataKey = await unlockWithPassphrase(h, pass);
	changed();
}

export async function unlockPasskey() {
	const h = vaultHeader();
	const keys = h?.methods.filter((m) => m.kind === "passkey") ?? [];
	if (!h || !keys.length) throw new Error("no passkey is set up on this device");
	const { credentialId, prf } = await getPrf(keys.map((k) => ({ credentialId: k.credentialId, prfSalt: k.prfSalt })));
	dataKey = unlockWithPasskey(h, credentialId, prf);
	changed();
}

export function lockNow() {
	dataKey = undefined;
	changed();
}

/** Calls `f` when this tab locks or unlocks. A lock set up in another tab reloads this one. */
export function onVault(f: () => void): () => void {
	listeners.add(f);
	const other = (e: StorageEvent) => {
		if (e.key === VAULT() && !dataKey) location.reload();
	};
	window.addEventListener("storage", other);
	return () => {
		listeners.delete(f);
		window.removeEventListener("storage", other);
	};
}

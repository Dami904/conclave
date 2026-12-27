// A half-written payment, kept per wallet so a reload or a closed tab does not lose it.
// Sealed by the device lock like the wallets; dropped once the payment is proposed.
import { LockedError, readSecure, writeSecure } from "./vault";
import { device } from "./wallets";

export interface Draft {
	kind: "deposit" | "pay" | "withdraw";
	to: string;
	amount: string;
	memo: string;
}

const key = (walletId: string) => `conclave${device() ? `:${device()}` : ""}:draft:${walletId}`;

/** A stored draft, or undefined if there is none, it is unreadable, or it is not a draft. */
export function parseDraft(x: unknown): Draft | undefined {
	const d = x as Draft;
	if (!d || !["deposit", "pay", "withdraw"].includes(d.kind)) return undefined;
	// `to` holds a post-quantum receive address (~2,200 characters); the amount and memo stay short.
	if (typeof d.to !== "string" || d.to.length > 4000) return undefined;
	if (![d.amount, d.memo].every((v) => typeof v === "string" && v.length <= 400)) return undefined;
	return { kind: d.kind, to: d.to, amount: d.amount, memo: d.memo };
}

export function loadDraft(walletId: string): Draft | undefined {
	try {
		return parseDraft(readSecure<unknown>(key(walletId)));
	} catch (e) {
		// Locked: start empty. Damaged: logged, then the next save replaces it (a draft is disposable).
		if (!(e instanceof LockedError)) console.error("the payment draft could not be read", e);
		return undefined;
	}
}

export function saveDraft(walletId: string, d: Draft) {
	try {
		if (!d.to.trim() && !d.amount.trim() && !d.memo.trim()) localStorage.removeItem(key(walletId));
		else writeSecure(key(walletId), d);
	} catch (e) {
		console.error("saving the payment draft failed", e);
	}
}

export const dropDraft = (walletId: string) => localStorage.removeItem(key(walletId));

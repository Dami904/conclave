// Hands a payment request from its page to the chosen wallet's new-payment form,
// within this tab only.
import type { PayRequest } from "../../src/core/payRequest";

const KEY = "conclave:pay-request";

export function stashRequest(r: PayRequest) {
	sessionStorage.setItem(KEY, JSON.stringify({ ...r, amount: r.amount?.toString() }));
}

/** The request waiting for a form, if any (read without removing; see dropRequest). */
export function peekRequest(): PayRequest | undefined {
	try {
		const raw = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { to: string; amount?: string; note?: string } | null;
		if (!raw || typeof raw.to !== "string") return undefined;
		return { to: raw.to, amount: raw.amount ? BigInt(raw.amount) : undefined, note: raw.note };
	} catch {
		return undefined;
	}
}

export const dropRequest = () => sessionStorage.removeItem(KEY);

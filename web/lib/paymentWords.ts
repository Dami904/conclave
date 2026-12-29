// Plain words for the wallet screens: time left instead of ledger numbers, a short check code for
// addresses too long to compare by eye, the proof's steps, what outsiders see of each kind of
// payment, and a payment page's title.
import { sha256 } from "@noble/hashes/sha2.js";
import { short } from "../../src/core/proposal";

/** Stellar closes a ledger about every 5 seconds. */
const LEDGER_SECONDS = 5;

/** "5 h 58 min left", or "ran out 2 h ago", from the current and the expiry ledger. */
export function timeLeft(nowLedger: number, expiryLedger: number | undefined): string {
	if (expiryLedger === undefined) return "unknown";
	const s = (expiryLedger - nowLedger) * LEDGER_SECONDS;
	if (s <= 0) {
		const past = -s;
		if (past < 90) return "ran out just now";
		if (past < 5400) return `ran out ${Math.round(past / 60)} min ago`;
		if (past < 129600) return `ran out ${Math.round(past / 3600)} h ago`;
		return `ran out ${Math.round(past / 86400)} d ago`;
	}
	if (s < 60) return "under a minute left";
	// Round to whole minutes first, so 5 h 59.9 min reads "6 h", never "5 h 60 min".
	const minutes = Math.round(s / 60);
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	if (h === 0) return `${m} min left`;
	return m ? `${h} h ${m} min left` : `${h} h left`;
}

// Crockford's base32: no I, L, O or U, so a code read aloud is not mistaken.
const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A six-character code for an address, such as "K7Q-M2X": the payer and the payee read it to each
 * other to confirm a pasted address is the right one. 30 bits: enough to catch a mistaken or swapped
 * address, not a guarantee against someone who grinds addresses to match a code.
 */
export function checkCode(address: string): string {
	const d = sha256(new TextEncoder().encode(address.replace(/\s+/g, "")));
	let bits = 0;
	let acc = 0;
	let out = "";
	for (const byte of d) {
		acc = (acc << 8) | byte;
		bits += 8;
		while (bits >= 5 && out.length < 6) {
			out += B32[(acc >> (bits - 5)) & 31];
			bits -= 5;
		}
		if (out.length === 6) break;
	}
	return `${out.slice(0, 3)}-${out.slice(3)}`;
}

/** The steps a payment goes through once its seals are in. */
export const PROOF_STEPS = ["Signing", "Making the proof", "Sending to Stellar", "Done"] as const;

/** Which of PROOF_STEPS a payment is at, from the runner's note on it. */
export function proofStep(note: string | undefined, sent: boolean): number {
	if (sent) return 3;
	if (!note) return 0;
	if (/Sending/i.test(note)) return 2;
	if (/Making the proof/i.test(note)) return 1;
	return 0;
}

/** What anyone looking at Stellar can see of a payment of this kind. */
export function outsidersSee(kind: "deposit" | "pay" | "withdraw" | undefined): string[] {
	if (kind === "deposit") return ["The amount going into the pool", "The account it came from (the relayer)", "A proof that the pool's rules were kept"];
	if (kind === "withdraw") return ["The amount leaving the pool", "The receiving account", "A proof that the pool's rules were kept"];
	return ["That the pool was used", "A proof that the pool's rules were kept", "Two sealed notes nobody else can open"];
}

/** A payment's words split for its card: the payment itself, then the rest (such as what stays in the wallet). Every word is kept. */
export function splitWords(words: string | undefined): [string, string] {
	if (!words) return ["", ""];
	// a sentence ends at a full stop followed by a space: never inside an amount (6.5) or an address (conclave2.ab…)
	const m = /\.\s+/.exec(words);
	if (!m) return [words.trim(), ""];
	return [words.slice(0, m.index + 1).trim(), words.slice(m.index + m[0].length).trim()];
}

/**
 * A payment page's title, short enough for a phone: the first sentence of its words, without "privately"
 * and its full stop, with the address-book name in place of the address when `named` is that address,
 * cut at a word past 60.
 */
export function pageTitle(words: string | undefined, named?: { address: string; name: string }): string {
	if (!words) return "A payment";
	let w = splitWords(words)[0].replace(/\.$/, "").replace(/ privately to /, " to ");
	if (named?.name) w = w.split(short(named.address)).join(named.name);
	if (w.length <= 60) return w;
	const cut = w.slice(0, 60);
	return `${cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:]$/, "")}…`;
}

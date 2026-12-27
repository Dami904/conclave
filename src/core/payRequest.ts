// Payment requests: a link that asks a Conclave wallet to pay this one privately.
//
//   https://<app>/#pay=<receive address>[&amount=<stroops>][&note=<text>]
//
// Everything is after `#`, so it never reaches a server. Opening it lets the payer pick
// one of their wallets and starts a proposal with these details filled in; their team
// still approves it as usual. The QR code holds the same link.
import qrcode from "qrcode-generator";
import { MAX_MEMO, checkMemo } from "./proposal";
import { RECEIVE_ADDRESS_TEXT, parseReceiveAddress } from "./noteBox";

export interface PayRequest {
	to: string;
	amount?: bigint;
	note?: string;
}

/** Same bound as a payment: up to 1e9 XLM in stroops (and a positive amount). */
const MAX_STROOPS = 10n ** 16n;

function checkAmount(a: bigint) {
	if (a <= 0n || a > MAX_STROOPS) throw new Error("the amount must be more than 0");
	return a;
}

export function formatPayRequest(appUrl: string, r: PayRequest): string {
	try {
		parseReceiveAddress(r.to);
	} catch {
		throw new Error("ask for payment to a Conclave receive address");
	}
	const q = new URLSearchParams();
	if (r.amount !== undefined) q.set("amount", checkAmount(r.amount).toString());
	const note = checkMemo(r.note);
	if (note) q.set("note", note);
	const rest = q.toString();
	return `${appUrl.split("#")[0]}#pay=${r.to}${rest ? `&${rest}` : ""}`;
}

export function parsePayRequest(link: string): PayRequest {
	const hash = link.includes("#") ? link.slice(link.indexOf("#") + 1) : link;
	const m = new RegExp(`^pay=(${RECEIVE_ADDRESS_TEXT})(?:&(.*))?$`).exec(hash.trim());
	if (!m) throw new Error("this is not a Conclave payment request");
	const q = new URLSearchParams(m[2] ?? "");
	const out: PayRequest = { to: m[1]! };
	const amount = q.get("amount");
	if (amount !== null) {
		if (!/^\d{1,17}$/.test(amount)) throw new Error("the request's amount is not valid");
		out.amount = checkAmount(BigInt(amount));
	}
	const note = q.get("note");
	if (note !== null) out.note = checkMemo(note.slice(0, MAX_MEMO + 1));
	return out;
}

/** The QR code for a link, as rows of dark (true) and light modules, without the quiet zone. */
export function qrMatrix(text: string): boolean[][] {
	// Low error correction: a post-quantum address alone is about 2.1 KB, and a code at level L holds 2953 bytes.
	if (new TextEncoder().encode(text).length > 2953) throw new Error("this link is too long for a QR code; share the link itself");
	const qr = qrcode(0, "L");
	qr.addData(text, "Byte");
	qr.make();
	const n = qr.getModuleCount();
	return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

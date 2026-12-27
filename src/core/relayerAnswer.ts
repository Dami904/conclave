// How a device reads the relayer's HTTP answer. Only a well-formed answer counts;
// a definite "failed" is believed only with a status that means it (200, 400, 413).
// Anything else (rate limits, 5xx, a proxy's error page) is "unknown": try later.
import type { TransactResult } from "../relayer/transact";

export function readRelayerAnswer(httpStatus: number, text: string): TransactResult & { retryAfterSec?: number } {
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return { status: "unknown", reason: `the relayer answered ${httpStatus} without a result` };
	}
	if (!body || typeof body !== "object") return { status: "unknown", reason: `the relayer answered ${httpStatus} without a result` };
	const b = body as { status?: unknown; reason?: unknown; tx?: unknown; note?: unknown; retryAfterSec?: unknown };
	const reason = typeof b.reason === "string" ? b.reason : `relayer answered ${httpStatus}`;
	const retryAfterSec = typeof b.retryAfterSec === "number" && b.retryAfterSec > 0 ? Math.min(b.retryAfterSec, 3600) : undefined;
	if (b.status === "confirmed" && httpStatus === 200) {
		return { status: "confirmed", ...(typeof b.tx === "string" ? { tx: b.tx } : {}), ...(typeof b.note === "string" ? { note: b.note } : {}) };
	}
	if (b.status === "failed" && [200, 400, 413].includes(httpStatus)) return { status: "failed", reason };
	return { status: "unknown", reason, ...(retryAfterSec ? { retryAfterSec } : {}) };
}

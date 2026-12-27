// base64url without padding, in one canonical form (no dependency; works in the browser and Node).
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function toB64url(b: Uint8Array): string {
	let out = "";
	for (let i = 0; i < b.length; i += 3) {
		const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
		const chars = [n >> 18, (n >> 12) & 63, (n >> 6) & 63, n & 63].map((c) => B64[c]);
		out += chars.slice(0, Math.min(4, Math.ceil(((b.length - i) * 4) / 3))).join("");
	}
	return out;
}
export function fromB64url(s: string): Uint8Array {
	if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error("not base64url");
	const out = new Uint8Array(Math.floor((s.length * 3) / 4));
	let bits = 0;
	let acc = 0;
	let j = 0;
	for (const c of s) {
		acc = (acc << 6) | B64.indexOf(c);
		bits += 6;
		if (bits >= 8) {
			bits -= 8;
			out[j++] = (acc >> bits) & 0xff;
		}
	}
	if (toB64url(out) !== s) throw new Error("not canonical base64url");
	return out;
}

// Payment requests: a link (and its QR code) asking a Conclave wallet to pay this
// wallet's private address, with an optional amount and note.
import { describe, expect, it } from "vitest";
import { formatReceiveAddress, viewEncryptionKey } from "../src/core/noteBox";
import { formatPayRequest, parsePayRequest, qrMatrix } from "../src/core/payRequest";

const to = formatReceiveAddress({ owner: 12345n, encKey: viewEncryptionKey(678n).publicKey });

describe("payment requests", () => {
	it("round-trips the address, amount and note through a link", () => {
		const link = formatPayRequest("https://app.example/x?device=a#home", { to, amount: 25_000_000n, note: "Rent, March & co" });
		expect(link.startsWith("https://app.example/x?device=a#pay=")).toBe(true);
		expect(parsePayRequest(link)).toEqual({ to, amount: 25_000_000n, note: "Rent, March & co" });
		expect(parsePayRequest(formatPayRequest("https://app.example/", { to }))).toEqual({ to });
	});

	it("refuses a bad address, amount or note", () => {
		expect(() => formatPayRequest("https://a/", { to: "GABC" })).toThrow(/receive address/);
		expect(() => formatPayRequest("https://a/", { to, amount: 0n })).toThrow(/amount/);
		expect(() => formatPayRequest("https://a/", { to, note: "x".repeat(281) })).toThrow();
		expect(() => parsePayRequest("#pay=nonsense")).toThrow(/payment request/);
		expect(() => parsePayRequest(`#pay=${to}&amount=-5`)).toThrow(/amount/);
		expect(() => parsePayRequest(`#pay=${to}&amount=1e9`)).toThrow(/amount/);
		expect(() => parsePayRequest("#join=abc")).toThrow(/payment request/);
	});

	it("makes a square QR matrix, the same every time", () => {
		const link = formatPayRequest("https://app.example/", { to, amount: 10_000_000n });
		const a = qrMatrix(link);
		expect(a.length).toBeGreaterThan(20);
		expect(a.every((row) => row.length === a.length)).toBe(true);
		// The three finder patterns: dark top-left corners.
		expect([a[0]![0], a[0]![a.length - 1], a[a.length - 1]![0]]).toEqual([true, true, true]);
		expect(qrMatrix(link)).toEqual(a);
	});

	it("fits the longest plain-text request in a QR code, and says so when a link cannot fit", () => {
		const longest = formatPayRequest("https://conclave.example.app/", { to, amount: 99_999_999_999_999n, note: "x".repeat(280) });
		expect(qrMatrix(longest).length).toBeGreaterThan(100);
		expect(() => qrMatrix(`${longest}${"%E2%82%AC".repeat(200)}`)).toThrow(/too long for a QR code/);
	});
});

// The approvals inbox: which open payments wait for this device's members.
import { describe, expect, it } from "vitest";
import { openPayments } from "../src/core/inbox";
import { type Doc, idHex } from "../src/core/setup";

const P = "aaaaaaaaaaaa";
const doc = (path: string, by: number, body: unknown = {}): Doc => ({ path, by, body }) as Doc;
const proposal = (id: string, by: number, extra: object = {}) =>
	doc(`spend/${id}/proposal`, by, { v: 1, id, kind: "pay", amount: "40000000", to: "conclave2.xyz", expiry: 1000, memo: "Rent", ...extra });
const commit = (id: string, seat: number) => doc(`spend/${id}/commit/${seat}`, seat, { identifier: idHex(seat), hiding: "1", binding: "1" });

describe("approvals inbox", () => {
	it("lists an open payment as waiting for me until one of my seats approves", () => {
		const docs = [proposal(P, 1)];
		const [item] = openPayments(docs, 2, [2], 500);
		expect(item).toMatchObject({ id: P, by: 1, kind: "pay", amount: 40000000n, memo: "Rent", approvals: [], needsMe: true });
		expect(openPayments([...docs, commit(P, 2)], 2, [2], 500)[0]!.needsMe).toBe(false);
	});

	it("leaves out sent, cancelled, refused and expired payments", () => {
		const base = [proposal(P, 1)];
		expect(openPayments([...base, doc(`spend/${P}/sent/1`, 1, { tx: "t" })], 2, [2], 500)).toEqual([]);
		expect(openPayments([...base, doc(`spend/${P}/cancel/1`, 1)], 2, [2], 500)).toEqual([]);
		expect(openPayments([...base, doc(`spend/${P}/refused/1`, 1, { reason: "no" })], 2, [2], 500)).toEqual([]);
		expect(openPayments(base, 2, [2], 1001)).toEqual([]);
	});

	it("a member who did not propose or approve cannot hide a payment by calling it sent", () => {
		const docs = [proposal(P, 1), doc(`spend/${P}/sent/3`, 3, { tx: "lie" })];
		expect(openPayments(docs, 2, [2], 500)).toHaveLength(1);
		expect(openPayments([...docs, commit(P, 3)], 2, [2], 500)).toEqual([]);
	});

	it("does not ask once enough members approved, and reads odd fields as unknown", () => {
		const full = [proposal(P, 1), commit(P, 1), commit(P, 3)];
		expect(openPayments(full, 2, [2], 500)[0]!.needsMe).toBe(false);
		const odd = openPayments([proposal(P, 1, { amount: "lots", memo: 7, kind: "steal" })], 2, [2], 500)[0]!;
		expect(odd).toMatchObject({ amount: undefined, memo: undefined, kind: undefined });
	});
});

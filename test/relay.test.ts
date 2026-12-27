// The relay: default deny, write-once slots with safe retries, size and path
// limits, and cursor reads. It is blind: it stores whatever sealed bytes it gets.
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { LIMITS, createRelay } from "../src/relay/handler";
import type { Logger } from "../src/relay/log";
import { memoryStore } from "../src/relay/memoryStore";

const quiet: Logger = { info() {}, error() {} };
const hex = (n: number) => randomBytes(n).toString("hex");
let relay: ReturnType<typeof createRelay>;
let wallet: string;
let key: string;

const put = (path: string, body: Uint8Array<ArrayBuffer> | string, k = key, w = wallet) =>
	relay(new Request(`http://relay/v1/w/${w}/d/${path}`, { method: "PUT", headers: { "x-conclave-access": k }, body }));
const get = (after = 0, k = key, w = wallet) =>
	relay(new Request(`http://relay/v1/w/${w}?after=${after}`, { headers: { "x-conclave-access": k } }));

describe("relay", () => {
	beforeEach(() => {
		relay = createRelay(memoryStore(), quiet);
		wallet = hex(16);
		key = hex(32);
	});

	it("stores documents and lists them in order after a cursor", async () => {
		expect((await put("dkg/1/round1", "a")).status).toBe(201);
		expect((await put("dkg/2/round1", "b")).status).toBe(201);
		const all = await (await get()).json();
		expect(all.docs.map((d: { path: string }) => d.path)).toEqual(["dkg/1/round1", "dkg/2/round1"]);
		const later = await (await get(all.docs[0].seq)).json();
		expect(later.docs.map((d: { path: string }) => d.path)).toEqual(["dkg/2/round1"]);
		expect(later.next).toBe(all.docs[1].seq);
	});

	it("a retried write with the same bytes succeeds; different bytes are refused", async () => {
		await put("spend/1/proposal", "x");
		expect((await put("spend/1/proposal", "x")).status).toBe(200);
		expect((await put("spend/1/proposal", "y")).status).toBe(409);
		const docs = (await (await get()).json()).docs;
		expect(docs).toHaveLength(1);
		expect(Buffer.from(docs[0].body, "base64").toString()).toBe("x");
	});

	it("a wrong key can neither read nor write, and looks like a missing wallet", async () => {
		await put("dkg/1/round1", "a");
		const other = hex(32);
		expect((await get(0, other)).status).toBe(404);
		expect((await put("dkg/9/round1", "evil", other)).status).toBe(404);
		expect((await get(0, key, hex(16))).status).toBe(404); // unknown wallet: same answer
	});

	it("refuses requests without a well-formed key or wallet id", async () => {
		expect((await put("dkg/1/round1", "a", "short")).status).toBe(404);
		expect((await put("dkg/1/round1", "a", key, "not-a-wallet")).status).toBe(404);
	});

	it("refuses bad paths and sizes", async () => {
		expect((await put("../etc", "a")).status).toBe(404);
		expect((await put("UPPER/case", "a")).status).toBe(400);
		expect((await put("dkg/1/round1", new Uint8Array(0))).status).toBe(413);
		expect((await put("dkg/1/round1", new Uint8Array(LIMITS.maxDocBytes + 1))).status).toBe(413);
	});
});

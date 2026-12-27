// The server's copy of the pool history: survives a damaged file, writes only
// when something changed, and reports sync failures.
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeToScVal, type rpc } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { historyToJson } from "../src/core/historyCodec";
import { HistoryMirror } from "../src/relayer/historyMirror";

const quiet = () => {
	const errors: string[] = [];
	return { errors, log: { info() {}, error: (m: string) => void errors.push(m) } };
};
const saved = (lastLedger: number) => JSON.stringify(historyToJson({ commitments: [], nullifiers: [], lastLedger }));
const server = (getEvents: () => Promise<unknown>) => ({ getEvents }) as unknown as rpc.Server;
const noEvents = server(async () => ({ events: [], cursor: "c1" }));

describe("pool history copy", () => {
	it("falls back to the previous copy when the file is damaged", () => {
		const dir = mkdtempSync(join(tmpdir(), "mirror-"));
		const file = join(dir, "h.json");
		writeFileSync(file, '{"commitm');
		writeFileSync(`${file}.bak`, saved(77));
		const { errors, log } = quiet();
		const m = new HistoryMirror(noEvents, "C", 5, file, log);
		expect(m.read(0).lastLedger).toBe(77);
		expect(errors.join()).toContain("unreadable");
	});

	it("starts empty, loudly, when no copy is readable", () => {
		const dir = mkdtempSync(join(tmpdir(), "mirror-"));
		const file = join(dir, "h.json");
		writeFileSync(file, "garbage");
		const { errors, log } = quiet();
		expect(new HistoryMirror(noEvents, "C", 5, file, log).read(0).lastLedger).toBe(5);
		expect(errors.some((e) => e.includes("starting the pool history copy from empty"))).toBe(true);
	});

	it("does not rewrite the file when nothing changed, and reports failed syncs", async () => {
		const dir = mkdtempSync(join(tmpdir(), "mirror-"));
		const file = join(dir, "h.json");
		writeFileSync(file, saved(9));
		const before = statSync(file).mtimeMs;
		const { log } = quiet();
		const m = new HistoryMirror(noEvents, "C", 5, file, log);
		await m.sync();
		expect(statSync(file).mtimeMs).toBe(before);
		expect(m.lastSyncAt).toBeTypeOf("number");
		expect(existsSync(`${file}.tmp`)).toBe(false);

		const failing = new HistoryMirror(server(async () => { throw new Error("startLedger must be within the ledger range"); }), "C", 5, file, log);
		await failing.sync();
		expect(failing.lastError).toContain("ledger range");
		expect(JSON.parse(readFileSync(file, "utf8")).lastLedger).toBe(9); // what it had is kept
	});

	it("writes new events to disk, keeping the previous copy as .bak", async () => {
		const dir = mkdtempSync(join(tmpdir(), "mirror-"));
		const file = join(dir, "h.json");
		writeFileSync(file, saved(5));
		const commitment = {
			topic: [nativeToScVal("new_commitment_event", { type: "symbol" }), nativeToScVal(42n, { type: "u256" })],
			value: nativeToScVal({ index: 0, encrypted_output: new Uint8Array([1, 2]) }, { type: { index: ["symbol", "u32"], encrypted_output: ["symbol", "bytes"] } }),
			ledger: 9,
		};
		const m = new HistoryMirror(server(async () => ({ events: [commitment], cursor: "c1" })), "C", 5, file, quiet().log);
		await m.sync();
		const onDisk = JSON.parse(readFileSync(file, "utf8")) as { commitments: unknown[]; lastLedger: number };
		expect(onDisk.commitments).toHaveLength(1);
		expect(onDisk.lastLedger).toBe(9);
		expect(JSON.parse(readFileSync(`${file}.bak`, "utf8")).lastLedger).toBe(5);
		// A restart reads it back.
		expect(new HistoryMirror(noEvents, "C", 5, file, quiet().log).read(0).commitments).toHaveLength(1);
	});

	it("serves the same text without rebuilding it until the history changes", async () => {
		const dir = mkdtempSync(join(tmpdir(), "mirror-"));
		const file = join(dir, "h.json");
		writeFileSync(file, saved(5));
		const m = new HistoryMirror(noEvents, "C", 5, file, quiet().log);
		const first = m.readText(0);
		expect(m.readText(0)).toBe(first);
		expect(JSON.parse(first).lastLedger).toBe(5);
	});
});

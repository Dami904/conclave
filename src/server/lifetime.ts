// How long the deployed contracts stay live before Stellar archives them.
// Archived entries can be restored (at a fee), but until then payments fail,
// so the server reports this and the operator extends in time
// (scripts/keep-alive.sh). Read-only.
import { rpc, xdr } from "@stellar/stellar-sdk";

export const LEDGERS_PER_DAY = 17_280;

export interface Lifetime { name: string; part: "instance" | "code"; liveUntil?: number; daysLeft?: number }

/** LedgerKey::ContractCode as base64 XDR: type 7, then the 32-byte hash. */
export function codeKey(hash: Uint8Array): string {
	if (hash.length !== 32) throw new Error("wasm hash must be 32 bytes");
	const b = new Uint8Array(36);
	new DataView(b.buffer).setInt32(0, 7);
	b.set(hash, 4);
	return Buffer.from(b).toString("base64");
}

type Rpc = Pick<rpc.Server, "getLatestLedger" | "getContractData"> & { serverURL?: { toString(): string } };

export async function readLifetimes(server: Rpc, rpcUrl: string, contracts: Record<string, string>): Promise<{ ledger: number; entries: Lifetime[] }> {
	const ledger = (await server.getLatestLedger()).sequence;
	const days = (until?: number) => (until === undefined ? undefined : Math.round(((until - ledger) / LEDGERS_PER_DAY) * 10) / 10);
	const entries: Lifetime[] = [];
	for (const [name, id] of Object.entries(contracts)) {
		let inst: Awaited<ReturnType<Rpc["getContractData"]>> | undefined;
		try {
			inst = await server.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent);
		} catch (error) {
			// Only "not found" means archived or missing; any other error is a failed read, and must not pass for one.
			if (!/not found/i.test((error as Error).message)) throw error;
			inst = undefined;
		}
		entries.push({ name, part: "instance", liveUntil: inst?.liveUntilLedgerSeq, daysLeft: days(inst?.liveUntilLedgerSeq) });
		// SDK 17 gives plain objects here.
		const exec = (inst?.val as unknown as { contractData?: { val?: { instance?: { executable?: { type: string; wasmHash?: { value: Record<string, number> } } } } } })?.contractData?.val?.instance?.executable;
		if (exec?.type !== "contractExecutableWasm" || !exec.wasmHash) continue; // built-in (the token): no code entry
		const hash = Uint8Array.from(Object.values(exec.wasmHash.value));
		const res = await fetch(rpcUrl, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: [codeKey(hash)] } }),
		});
		const until = ((await res.json()) as { result?: { entries?: { liveUntilLedgerSeq?: number }[] } }).result?.entries?.[0]?.liveUntilLedgerSeq;
		entries.push({ name, part: "code", liveUntil: until, daysLeft: days(until) });
	}
	return { ledger, entries };
}

/** An account's native balance in XLM (the SDK gives stroops as a bigint, or a function returning one). */
export async function readXlm(server: Pick<rpc.Server, "getAccountEntry">, address: string): Promise<number> {
	const entry = (await server.getAccountEntry(address)) as unknown as { balance: bigint | (() => { toString(): string }) };
	const stroops = typeof entry.balance === "function" ? BigInt(entry.balance().toString()) : BigInt(entry.balance);
	return Number(stroops) / 1e7;
}

/** Below this the relayer can pay only a few dozen more transactions and faucet deposits. */
export const LOW_RELAYER_XLM = 1_000;

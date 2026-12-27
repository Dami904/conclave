// Read-only pool calls by simulation: no account, no fee, nothing sent.
// Used to check a history copy against the chain.
import { Account, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";

export interface PoolReader {
	isKnownRoot(root: bigint): Promise<boolean>;
	isSpent(nullifier: bigint): Promise<boolean>;
}

export function poolReader(server: rpc.Server, poolId: string, passphrase = Networks.TESTNET): PoolReader {
	const pool = new Contract(poolId);
	const read = async (op: xdr.Operation) => {
		const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), { fee: "100", networkPassphrase: passphrase }).addOperation(op).setTimeout(60).build();
		const sim = await server.simulateTransaction(tx);
		if (rpc.Api.isSimulationError(sim)) throw new Error(`pool read failed: ${sim.error}`);
		return scValToNative(sim.result!.retval) as unknown;
	};
	return {
		async isKnownRoot(root) {
			return (await read(pool.call("is_known_root", nativeToScVal(root, { type: "u256" })))) === true;
		},
		async isSpent(nullifier) {
			return (await read(pool.call("is_spent", nativeToScVal(nullifier, { type: "u256" })))) === true;
		},
	};
}

// A stand-in pool for runner tests: applies spends the real circuit accepts
// and answers read-only checks from its own honest state.
import { emptyHistory, type PoolHistory } from "../src/core/history";
import { PoolTree } from "../src/core/merkle";
import { withSignature } from "../src/core/spend";
import type { RunnerDeps } from "../src/core/walletRunner";
import type { circuitHasher, loadCalc } from "./support";

type Hasher = Awaited<ReturnType<typeof circuitHasher>>;

/**
 * A stand-in pool: applies a spend once (the real circuit must accept its
 * witness), remembers every root it has had, and answers the devices'
 * read-only checks from its own honest state. `served` is what devices are
 * handed as "history"; tests may tamper with it.
 */
export function fakePool(hasher: Hasher, circuit: Awaited<ReturnType<typeof loadCalc>>) {
	const state = { history: emptyHistory(0) as PoolHistory, roots: new Set<bigint>(), submitted: [] as { extAmount: bigint; recipient: string }[], resets: 0 };
	let served = (h: PoolHistory) => h;
	const remember = async () => {
		const tree = await PoolTree.create(hasher.levels, hasher.compress);
		for (let i = 0; i + 1 < state.history.commitments.length; i += 2) await tree.insertPair(state.history.commitments[i]!.commitment, state.history.commitments[i + 1]!.commitment);
		state.roots.add(tree.root());
	};
	const deps: RunnerDeps = {
		hasher: async () => hasher,
		history: async () => served(state.history),
		latestLedger: async () => 1000,
		relayerAddress: async () => "GAZGXJTOXD7TFVQTLP2BKXH5V2FBYWAPA2GMPZWD7KH4RR3NVU2NOXXV",
		pool: "CABZ6B6NGZUCV5QD42X6CAHAJNMN6DCPB65XTXZJRNI4XJZP4I2Q4J6X",
		token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
		reader: {
			isKnownRoot: async (root) => state.roots.has(root),
			isSpent: async (n) => state.history.nullifiers.includes(n),
		},
		resetHistory: () => void state.resets++,
		prove: async (checked, sig) => {
			await circuit.calculateWitness(withSignature(checked.spend, sig), true);
			return { proof: { a: "", b: "", c: "" }, seconds: 0 };
		},
		submit: async (checked) => {
			const h = state.history;
			const n = h.commitments.length;
			if (checked.spend.public.inputNullifier.some((x) => h.nullifiers.includes(x))) return { status: "failed", reason: "spent" };
			state.history = {
				...h,
				commitments: [
					...h.commitments,
					{ index: n, commitment: checked.spend.public.outputCommitment[0]!, encryptedOutput: checked.ext.encryptedOutput0, ledger: 10 + n },
					{ index: n + 1, commitment: checked.spend.public.outputCommitment[1]!, encryptedOutput: checked.ext.encryptedOutput1, ledger: 10 + n },
				],
				nullifiers: [...h.nullifiers, ...checked.spend.public.inputNullifier],
				lastLedger: 10 + n,
			};
			state.submitted.push({ extAmount: checked.ext.extAmount, recipient: checked.ext.recipient });
			await remember();
			return { status: "confirmed", tx: `tx${n}` };
		},
	};
	return { deps, state, serve: (f: (h: PoolHistory) => PoolHistory) => {
			served = f;
		},
	};
}


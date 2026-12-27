// Well-formed relayer requests for tests: real pool and token ids, external data
// that matches its hash. `tweak` edits the external data before hashing.
import { Keypair } from "@stellar/stellar-sdk";
import { hashExtData } from "../src/core/extData";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import type { RelayerConfig, TransactRequest } from "../src/relayer/transact";
import { BOX_BYTES } from "../src/core/noteBox";

export const POOL = "CABZ6B6NGZUCV5QD42X6CAHAJNMN6DCPB65XTXZJRNI4XJZP4I2Q4J6X";
export const TOKEN = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

/** The testnet USDC token (Circle's issuer) and a stand-in pool id, for a second pool in tests. */
export const USDC_TOKEN = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
export const USDC_POOL = "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR";

export function relayerFixture(pool = POOL, token = TOKEN, asset?: "XLM" | "USDC", relayer = Keypair.random().publicKey()) {
	const cfg: RelayerConfig = { pool, token, network: "testnet", identity: "x", relayerAddress: relayer, ...(asset ? { asset } : {}) };
	let n = 0;
	const request = (tweak: (e: TransactRequest["ext"]) => void = () => {}): TransactRequest => {
		const ext = { recipient: relayer, extAmount: String(STROOPS_PER_XLM), encryptedOutput0: "ab".repeat(BOX_BYTES), encryptedOutput1: "cd".repeat(BOX_BYTES) };
		tweak(ext);
		const hash = hashExtData({ recipient: ext.recipient, extAmount: BigInt(ext.extAmount), encryptedOutput0: Buffer.from(ext.encryptedOutput0, "hex"), encryptedOutput1: Buffer.from(ext.encryptedOutput1, "hex") }, pool, token);
		n += 2;
		return {
			proof: { a: "1".repeat(128), b: "2".repeat(256), c: "3".repeat(128) },
			pub: { root: "5", publicAmount: "7", extDataHash: hash.toString(), expiry: 100, inputNullifier: [String(10 + n), String(11 + n)], outputCommitment: ["21", "22"] },
			ext,
			...(asset && asset !== "XLM" ? { pool } : {}),
		};
	};
	return { relayer, cfg, request };
}

// A fixed example of the external-data hash inputs, shared with the pool-core Rust test.
// vector by test/ext-data.test.ts and the pool-core Rust test.
import { StrKey } from "@stellar/stellar-sdk";

const fill = (b: number) => Buffer.alloc(32, b);
export const VECTOR = {
	pool: StrKey.encodeContract(fill(1)),
	token: StrKey.encodeContract(fill(2)),
	recipient: StrKey.encodeEd25519PublicKey(fill(3)),
	extAmount: -12345678n,
	encryptedOutput0: new Uint8Array([1, 2, 3]),
	encryptedOutput1: new Uint8Array([4, 5, 6, 7]),
};


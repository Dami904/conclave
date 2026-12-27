// The pool binds every proof to its "external data": who receives a
// withdrawal, how much moves in or out, and the two encrypted notes. This
// computes the same hash as pool-core's `hash_ext_data`:
//   keccak256(XDR(ExtDataDomain as a Soroban map)) mod BN254 field
// The pool and token come from the pool's own state, so a hash made for one
// pool or token never matches another.
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToNumberBE } from "@noble/curves/utils.js";

export const BN254_FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

export interface ExtData {
	/** Receives a withdrawal (negative extAmount). Any address otherwise. */
	recipient: string;
	/** Positive for a deposit, negative for a withdrawal, zero for a private payment. */
	extAmount: bigint;
	encryptedOutput0: Uint8Array;
	encryptedOutput1: Uint8Array;
}

/** The Soroban map a `#[contracttype]` struct encodes to: symbol keys, sorted. */
export function extDataDomainScVal(ext: ExtData, pool: string, token: string): xdr.ScVal {
	const fields: [string, xdr.ScVal][] = [
		["encrypted_output0", xdr.ScVal.scvBytes(Buffer.from(ext.encryptedOutput0))],
		["encrypted_output1", xdr.ScVal.scvBytes(Buffer.from(ext.encryptedOutput1))],
		["ext_amount", nativeToScVal(ext.extAmount, { type: "i256" })],
		["pool", new Address(pool).toScVal()],
		["recipient", new Address(ext.recipient).toScVal()],
		["token", new Address(token).toScVal()],
	];
	fields.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	return xdr.ScVal.scvMap(fields.map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })));
}

export function hashExtData(ext: ExtData, pool: string, token: string): bigint {
	const payload = extDataDomainScVal(ext, pool, token).toXDR();
	return bytesToNumberBE(keccak_256(payload)) % BN254_FIELD;
}

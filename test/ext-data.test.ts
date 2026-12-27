// The app's external-data hash must equal the pool contract's. The same fixed
// example is asserted in contracts/pool-core (Rust), against the contract code.
import { describe, expect, it } from "vitest";
import { hashExtData } from "../src/core/extData";
import { VECTOR } from "./ext-data-vector";

// Keep in sync with `conclave_ext_data_hash_matches_the_app` in
// contracts/pool/src/test.rs.
const EXPECTED = "2cffae102c48549a523678e8320e77bbe7cc00092c4098fa4b44df93971732a0";

describe("external data hash", () => {
	it("matches the shared fixed example", () => {
		const hex = hashExtData(VECTOR, VECTOR.pool, VECTOR.token).toString(16).padStart(64, "0");
		expect(hex).toBe(EXPECTED);
	});

	it("changes when any field changes", () => {
		const base = hashExtData(VECTOR, VECTOR.pool, VECTOR.token);
		expect(hashExtData({ ...VECTOR, extAmount: VECTOR.extAmount - 1n }, VECTOR.pool, VECTOR.token)).not.toBe(base);
		expect(hashExtData({ ...VECTOR, encryptedOutput1: new Uint8Array([4, 5, 6, 8]) }, VECTOR.pool, VECTOR.token)).not.toBe(base);
		expect(hashExtData(VECTOR, VECTOR.token, VECTOR.token)).not.toBe(base);
	});
});

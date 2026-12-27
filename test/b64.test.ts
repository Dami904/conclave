// base64url in one canonical form: anything that would not re-encode to itself is refused.
import { describe, expect, it } from "vitest";
import { fromB64url, toB64url } from "../src/core/b64";

describe("base64url", () => {
	it("round-trips every length", () => {
		for (let n = 0; n < 8; n++) {
			const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
			expect(fromB64url(toB64url(b))).toEqual(b);
		}
	});
	it("refuses non-canonical input (stray low bits, padding, other alphabets)", () => {
		expect(toB64url(new Uint8Array([0xff]))).toBe("_w");
		expect(() => fromB64url("_x")).toThrow(); // same byte, but its unused low bits are set
		expect(() => fromB64url("_w==")).toThrow();
		expect(() => fromB64url("+w")).toThrow();
		expect(() => fromB64url("A")).toThrow();
	});
});

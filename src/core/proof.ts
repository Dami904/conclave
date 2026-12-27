// Converts a snarkjs Groth16 proof into the pool's `Groth16Proof` (contract
// types): G1 = x||y, G2 = x.c1||x.c0||y.c1||y.c0, each coordinate 32 bytes
// big-endian. snarkjs writes G2 coordinates as [c0, c1].
export interface SnarkjsProof {
	pi_a: string[];
	pi_b: string[][];
	pi_c: string[];
}

const be32 = (decimal: string) => BigInt(decimal).toString(16).padStart(64, "0");

export function toSorobanProof(p: SnarkjsProof): { a: string; b: string; c: string } {
	const [ax, ay] = p.pi_a as [string, string];
	const [[bx0, bx1], [by0, by1]] = p.pi_b as [[string, string], [string, string]];
	const [cx, cy] = p.pi_c as [string, string];
	return {
		a: be32(ax) + be32(ay),
		b: be32(bx1) + be32(bx0) + be32(by1) + be32(by0),
		c: be32(cx) + be32(cy),
	};
}

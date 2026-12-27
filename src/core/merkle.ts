// The app's copy of the pool's commitment tree (pool-core merkle_with_history):
// leaves are inserted two at a time, empty slots hold the per-level zero hash,
// and nodes are Poseidon2 compressions. `compress` is injected so the app and
// the tests use the circuit's own hash code.

/** Leaf-level zero: Poseidon2("XLM"), as in soroban-utils' ZERO_HASHES[0]. */
export const ZERO_LEAF = 0x25302288db99350344974183ce310d63b53abb9ef0f8575753eed36e0118f9cen;

export type Compress = (left: bigint, right: bigint) => Promise<bigint>;

export async function zeroHashes(levels: number, compress: Compress): Promise<bigint[]> {
	const zeros = [ZERO_LEAF];
	for (let i = 1; i <= levels; i++) zeros.push(await compress(zeros[i - 1]!, zeros[i - 1]!));
	return zeros;
}

export class PoolTree {
	private readonly layers: bigint[][];
	private constructor(
		readonly levels: number,
		private readonly zeros: bigint[],
		private readonly compress: Compress,
	) {
		this.layers = Array.from({ length: levels + 1 }, () => []);
	}

	static async create(levels: number, compress: Compress): Promise<PoolTree> {
		return new PoolTree(levels, await zeroHashes(levels, compress), compress);
	}

	get size(): number {
		return this.layers[0]!.length;
	}

	/** The pool inserts a transaction's two outputs together. */
	async insertPair(left: bigint, right: bigint): Promise<void> {
		if (this.size + 2 > 2 ** this.levels) throw new Error("tree is full");
		this.layers[0]!.push(left, right);
		let index = this.size - 1;
		for (let level = 1; level <= this.levels; level++) {
			index >>= 1;
			const below = this.layers[level - 1]!;
			const l = below[2 * index] ?? this.zeros[level - 1]!;
			const r = below[2 * index + 1] ?? this.zeros[level - 1]!;
			this.layers[level]![index] = await this.compress(l, r);
		}
	}

	root(): bigint {
		return this.layers[this.levels]![0] ?? this.zeros[this.levels]!;
	}

	indexOf(leaf: bigint): number {
		return this.layers[0]!.indexOf(leaf);
	}

	/** Sibling at each level, lowest first, as the circuit's MerkleProof takes them. */
	path(index: number): bigint[] {
		if (index < 0 || index >= this.size) throw new Error(`no leaf at ${index}`);
		const elements: bigint[] = [];
		for (let level = 0; level < this.levels; level++) {
			const sibling = index ^ 1;
			elements.push(this.layers[level]![sibling] ?? this.zeros[level]!);
			index >>= 1;
		}
		return elements;
	}
}

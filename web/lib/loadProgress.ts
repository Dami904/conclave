// The first time a wallet opens, its first refresh reads the whole pool history: say which step is running.
export interface LoadStep {
	/** 1: our server's history copy, 2: Stellar's newest ledgers, 3: the team's documents on the relay. */
	step: 1 | 2 | 3;
	/** Pool notes read so far. */
	notes: number;
}

const WORDS = { 1: "Reading the pool's history from our copy…", 2: "Catching up with Stellar", 3: "Reading the team's sealed documents" } as const;

export function progressText(p: LoadStep | undefined, seconds: number): string {
	if (!p) return `Starting… (${seconds} s)`;
	const read = p.step > 1 ? ` · ${p.notes.toLocaleString("en-US")} ${p.notes === 1 ? "note" : "notes"} read` : "";
	return `Step ${p.step} of 3 · ${WORDS[p.step]}${read} (${seconds} s)`;
}

type Listener = (p: LoadStep) => void;
let last: LoadStep | undefined;
const listeners = new Set<Listener>();

/** One per page: the pool engines report into it, the loading card listens. */
export const loadProgress = {
	set(p: LoadStep) {
		last = p;
		for (const l of listeners) {
			// A display bug must never stop the wallet from loading: history() calls this.
			try {
				l(p);
			} catch (e) {
				console.error("load progress listener failed", e);
			}
		}
	},
	current: () => last,
	/** Forget the last load's step, so a new wallet does not start from another's "Step 3 of 3". */
	clear() {
		last = undefined;
	},
	listen(l: Listener): () => void {
		listeners.add(l);
		return () => listeners.delete(l);
	},
};

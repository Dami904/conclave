// The try-alone guide: four steps a judge can follow, each ticked from what the wallet has really sent.

type Kind = "deposit" | "pay" | "withdraw";
interface Sent { id: string; kind?: Kind; sent?: string; cancelled?: boolean; refused?: string }

export interface DemoStep {
	key: Kind | "outsiders";
	done: boolean;
	/** The first step not done yet. */
	next: boolean;
	/** The transaction that did it. */
	tx?: string;
	/** For "what outsiders saw": every transaction so far, in the order the wallet lists them. */
	txs?: string[];
}

export function demoSteps(proposals: readonly Sent[]): DemoStep[] {
	const ok = proposals.filter((p) => p.sent && !p.cancelled && !p.refused);
	const txOf = (k: Kind) => ok.find((p) => p.kind === k)?.sent;
	const steps: DemoStep[] = (["deposit", "withdraw", "pay"] as const).map((k) => ({ key: k, done: Boolean(txOf(k)), next: false, tx: txOf(k) }));
	const txs = ok.map((p) => p.sent!);
	steps.push({ key: "outsiders", done: steps.every((s) => s.done), next: false, txs });
	const first = steps.find((s) => !s.done);
	if (first) first.next = true;
	return steps;
}

/** A new demo wallet's name: numbered after the demos already on this device, and saying USDC when it holds USDC. */
export function demoName(existing: readonly string[], asset: "XLM" | "USDC"): string {
	const n = existing.filter((x) => /^(Demo wallet|USDC demo)( \d+)?$/.test(x)).length;
	const base = asset === "USDC" ? "USDC demo" : "Demo wallet";
	return n ? `${base} ${n + 1}` : base;
}

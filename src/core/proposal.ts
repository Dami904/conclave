// Proposals: what a member asks the team to approve.
//
// The proposer writes every choice needed to rebuild the exact payment (which
// notes, blindings, the random values of each encrypted note). Each approving
// device then rebuilds the payment from ITS OWN view of the wallet with
// `checkProposal`, describes it in plain words, and signs only the message it
// computed itself. A proposer (or relay) that lies about anything produces a
// different message, a refused check, or a proof the pool rejects.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { type ExtData, hashExtData } from "./extData";
import { type BoxSeed, type ReceiveAddress, formatReceiveAddress, newBoxSeed, parseReceiveAddress, sealNote } from "./noteBox";
import { type NoteHasher, type PreparedSpend, type SpendInput, type TeamPublic, placeholderInput, prepareSpend } from "./spend";
import type { OwnedNote, WalletView } from "./wallet";
import { ASSETS, type AssetCode, amountText } from "./assets";

export const STROOPS_PER_XLM = 10_000_000n;
/** A proposal waits at most this long for approvals: 24 hours of 5-second ledgers. */
export const EXPIRY_LEDGERS = 17_280;
/** How long the proposer may keep a payment open, in ledgers (5 s each). Shorter means less time for a stale approval to be used. */
export const EXPIRY_CHOICES = { "1h": 720, "6h": 4_320, "24h": EXPIRY_LEDGERS } as const;
export type ExpiryChoice = keyof typeof EXPIRY_CHOICES;
export const DEFAULT_EXPIRY: ExpiryChoice = "6h";

export function expiryLedgers(choice: unknown = DEFAULT_EXPIRY): number {
	if (typeof choice !== "string" || !Object.hasOwn(EXPIRY_CHOICES, choice)) throw new Error("a payment stays open for 1, 6 or 24 hours");
	return EXPIRY_CHOICES[choice as ExpiryChoice];
}

export type Intent =
	| { kind: "deposit"; amount: bigint }
	| { kind: "pay"; amount: bigint; to: ReceiveAddress }
	| { kind: "withdraw"; amount: bigint; to: string };

type Hex = string;
interface ProposalInput { index: number | null; blinding: string }
interface ProposalOutput { amount: string; blinding: string; seed: { eph: Hex; kem: Hex; nonce: Hex } }

export interface Proposal {
	v: 1;
	id: string;
	kind: Intent["kind"];
	amount: string;
	/** pay: a receive address; withdraw: a Stellar account (G...). */
	to?: string;
	inputs: [ProposalInput, ProposalInput];
	/** outputs[0] goes to the recipient (pay) or the team; outputs[1] is the team's change. */
	outputs: [ProposalOutput, ProposalOutput];
	expiry: number;
	/** A short note for the members (sealed on the relay; never on chain). */
	memo?: string;
	/** The ledger it was proposed at, for display (older proposals lack it: they were open 24 hours). */
	at?: number;
	/** One step of a batch the team approved (batch.ts). */
	batch?: { id: string; step: number };
}

/** The longest note a proposal may carry, in characters. */
export const MAX_MEMO = 280;

/** A note is plain text of at most MAX_MEMO characters, without control characters. */
export function checkMemo(memo: unknown): string | undefined {
	if (memo === undefined) return undefined;
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
	if (typeof memo !== "string" || [...memo].length > MAX_MEMO || /[\u0000-\u001f\u007f]/.test(memo)) {
		throw new Error(`the note must be plain text of at most ${MAX_MEMO} characters`);
	}
	return memo.trim() || undefined;
}

export interface ProposalContext {
	hasher: NoteHasher;
	team: TeamPublic;
	wallet: WalletView;
	pool: string;
	token: string;
	/** The pool's asset (XLM if not given): only for wording and the faucet cap; the token is what the pool checks. */
	asset?: AssetCode;
	/** The account that submits; it is the ext-data recipient unless cashing out. */
	relayer: string;
}

const field = () => BigInt(`0x${bytesToHex(crypto.getRandomValues(new Uint8Array(31)))}`);
const seedJson = (s: BoxSeed) => ({ eph: bytesToHex(s.kem.eph), kem: bytesToHex(s.kem.kem), nonce: bytesToHex(s.nonce) });
const seedOf = (o: ProposalOutput): BoxSeed => {
	const h = (x: unknown, len: number) => {
		if (typeof x !== "string" || !new RegExp(`^[0-9a-f]{${len * 2}}$`).test(x)) throw new Error("a note seed is malformed (an older proposal?)");
		return hexToBytes(x);
	};
	return { kem: { eph: h(o.seed?.eph, 32), kem: h(o.seed?.kem, 32) }, nonce: h(o.seed?.nonce, 24) };
};
const G_ACCOUNT = /^G[A-Z2-7]{55}$/;

/** A private payment lands in this wallet's pool, so the address must be for the same asset, or nobody would find the note. */
function sameAsset(to: ReceiveAddress, ctx: Pick<ProposalContext, "asset">) {
	const theirs = to.asset ?? "XLM";
	const ours = ctx.asset ?? "XLM";
	if (theirs !== ours) throw new Error(`this address receives ${theirs}; this wallet holds ${ours}`);
}

/**
 * What a finished proposal did, for the history list only. It is never used to
 * decide whether to sign: that is checkProposal's job.
 */
export function pastWords(p: Proposal, asset: AssetCode = "XLM"): string {
	const amount = xlm(BigInt(p.amount), asset);
	if (p.kind === "deposit") return `Added ${amount} from the testnet faucet.`;
	if (p.kind === "pay") return `Paid ${amount} privately to ${short(p.to ?? "")}.`;
	return `Cashed out ${amount} publicly to ${(p.to ?? "").slice(0, 6)}…${(p.to ?? "").slice(-4)}.`;
}

/** What a payment that was called off would have done, for the history list only. */
export function offWords(p: Proposal, asset: AssetCode = "XLM"): string {
	const amount = /^\d{1,20}$/.test(String(p.amount)) ? xlm(BigInt(p.amount), asset) : "an amount";
	if (p.kind === "deposit") return `Was to add ${amount} from the testnet faucet.`;
	if (p.kind === "pay") return `Was to pay ${amount} privately to ${short(String(p.to ?? ""))}.`;
	return `Was to cash out ${amount} to ${String(p.to ?? "").slice(0, 6)}…${String(p.to ?? "").slice(-4)}.`;
}

/** An amount in the smallest unit, with its asset's name (XLM unless said otherwise). */
export function xlm(stroops: bigint, asset: AssetCode = "XLM"): string {
	return amountText(stroops, asset);
}

/** The smallest single note that covers `amount`, else the two largest if they do. */
function pickNotes(notes: OwnedNote[], amount: bigint): OwnedNote[] {
	const unspent = notes.filter((n) => !n.spent).sort((a, b) => (a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0));
	const single = unspent.find((n) => n.amount >= amount);
	if (single) return [single];
	const [a, b] = unspent.slice(-2);
	if (a && b && a.amount + b.amount >= amount) return [b, a];
	throw new Error(unspent.length > 2 ? "this needs more than two notes; combine them first (not built yet)" : "not enough money in the wallet");
}

export function buildProposal(
	ctx: ProposalContext,
	intent: Intent,
	currentLedger: number,
	memo?: string,
	batch?: { id: string; step: number },
	expiry: ExpiryChoice = DEFAULT_EXPIRY,
): Proposal {
	const note = checkMemo(memo);
	if (intent.amount <= 0n) throw new Error("amount must be more than zero");
	if (intent.kind === "deposit" && intent.amount > ASSETS[ctx.asset ?? "XLM"].maxDeposit) throw new Error(`the demo faucet adds at most ${xlm(ASSETS[ctx.asset ?? "XLM"].maxDeposit, ctx.asset)}`);
	if (intent.kind === "withdraw" && !G_ACCOUNT.test(intent.to)) throw new Error("cash out needs a Stellar account address (G...)");
	if (intent.kind === "pay") sameAsset(intent.to, ctx);
	const used = intent.kind === "deposit" ? [] : pickNotes(ctx.wallet.notes, intent.amount);
	const inSum = used.reduce((s, n) => s + n.amount, 0n);
	const inputs = [0, 1].map((k): ProposalInput => {
		const n = used[k];
		return n ? { index: n.index, blinding: n.blinding.toString() } : { index: null, blinding: field().toString() };
	}) as [ProposalInput, ProposalInput];
	const first = intent.kind === "deposit" ? intent.amount : intent.kind === "pay" ? intent.amount : inSum - intent.amount;
	const second = intent.kind === "pay" ? inSum - intent.amount : 0n;
	const out = (amount: bigint): ProposalOutput => ({ amount: amount.toString(), blinding: field().toString(), seed: seedJson(newBoxSeed()) });
	return {
		v: 1,
		id: bytesToHex(crypto.getRandomValues(new Uint8Array(6))),
		kind: intent.kind,
		amount: intent.amount.toString(),
		to: intent.kind === "pay" ? formatReceiveAddress(intent.to) : intent.kind === "withdraw" ? intent.to : undefined,
		inputs,
		outputs: [out(first), out(second)],
		expiry: currentLedger + expiryLedgers(expiry),
		at: currentLedger,
		...(note ? { memo: note } : {}),
		...(batch ? { batch } : {}),
	};
}

export interface CheckedProposal {
	words: string;
	spend: PreparedSpend;
	ext: ExtData;
}

/**
 * Rebuilds the payment a proposal describes from this device's own wallet
 * view and refuses anything that does not add up. Approvers sign only
 * `spend.message` from this result.
 */
export async function checkProposal(ctx: ProposalContext, p: Proposal, currentLedger: number): Promise<CheckedProposal> {
	if (p.v !== 1) throw new Error("unknown proposal version");
	if (!/^[0-9a-f]{12}$/.test(p.id)) throw new Error("bad proposal id");
	if (currentLedger > p.expiry) throw new Error("this proposal has expired");
	if (p.expiry > currentLedger + EXPIRY_LEDGERS + 120) throw new Error("this proposal stays open for longer than 24 hours");
	const amount = BigInt(p.amount);
	if (amount <= 0n) throw new Error("amount must be more than zero");
	checkMemo(p.memo);

	// Inputs: real notes must be the team's own, unspent, and distinct.
	const inputs: SpendInput[] = [];
	const seen = new Set<number>();
	for (const i of p.inputs) {
		if (i.index === null) {
			inputs.push(placeholderInput(ctx.hasher.levels, BigInt(i.blinding)));
			continue;
		}
		const note = ctx.wallet.notes.find((n) => n.index === i.index);
		if (!note) throw new Error(`input ${i.index} is not one of this wallet's notes`);
		if (note.spent) throw new Error(`note ${i.index} is already spent`);
		if (seen.has(i.index)) throw new Error("the same note is used twice");
		seen.add(i.index);
		if (note.blinding.toString() !== i.blinding) throw new Error(`input ${i.index} does not match the note this device found`);
		inputs.push({ amount: note.amount, blinding: note.blinding, pathIndex: note.index, pathElements: ctx.wallet.tree.path(note.index) });
	}
	const inSum = inputs.reduce((s, i) => s + i.amount, 0n);
	const [o0, o1] = p.outputs.map((o) => ({ amount: BigInt(o.amount), blinding: BigInt(o.blinding) }));
	if (o0!.amount < 0n || o1!.amount < 0n) throw new Error("negative output");

	// Who gets each output, and what goes in or out of the pool publicly.
	const team = ctx.wallet.address;
	let to0: ReceiveAddress = team;
	let extAmount = 0n;
	let extRecipient = ctx.relayer;
	let words: string;
	switch (p.kind) {
		case "deposit":
			if (inSum !== 0n) throw new Error("a deposit spends no notes");
			if (amount > ASSETS[ctx.asset ?? "XLM"].maxDeposit) throw new Error("deposit above the faucet limit");
			if (o0!.amount !== amount || o1!.amount !== 0n) throw new Error("deposit outputs do not match the amount");
			extAmount = amount;
			words = `Add ${xlm(amount, ctx.asset)} from the testnet faucet to the wallet.`;
			break;
		case "pay": {
			to0 = parseReceiveAddress(p.to ?? "");
			sameAsset(to0, ctx);
			if (to0.owner === team.owner) throw new Error("this pays the wallet itself");
			if (o0!.amount !== amount) throw new Error("the payment output does not match the amount");
			if (o1!.amount !== inSum - amount) throw new Error("the change does not come back to the wallet");
			words = `Pay ${xlm(amount, ctx.asset)} privately to ${short(p.to!)}. ${xlm(o1!.amount, ctx.asset)} stays in the wallet.`;
			break;
		}
		case "withdraw":
			if (!G_ACCOUNT.test(p.to ?? "")) throw new Error("cash out needs a Stellar account address");
			if (o0!.amount !== inSum - amount || o1!.amount !== 0n) throw new Error("the change does not come back to the wallet");
			extAmount = -amount;
			extRecipient = p.to!;
			words = `Cash out ${xlm(amount, ctx.asset)} publicly to ${p.to!.slice(0, 6)}…${p.to!.slice(-4)}. ${xlm(o0!.amount, ctx.asset)} stays in the wallet.`;
			break;
		default:
			throw new Error("unknown proposal kind");
	}

	// Encrypted notes: rebuilt from the proposer's random values; the team's own can be opened too.
	const boxes = [
		sealNote(to0, o0!, seedOf(p.outputs[0])),
		sealNote(team, o1!, seedOf(p.outputs[1])),
	];
	const ext: ExtData = { recipient: extRecipient, extAmount, encryptedOutput0: boxes[0]!, encryptedOutput1: boxes[1]! };
	const spend = await prepareSpend(ctx.hasher, {
		team: ctx.team,
		inputs: inputs as [SpendInput, SpendInput],
		outputs: [{ ...o0!, pubkey: to0.owner }, { ...o1!, pubkey: team.owner }],
		publicAmount: extAmount, // pool fee is 0
		extDataHash: hashExtData(ext, ctx.pool, ctx.token),
		expiry: p.expiry,
		root: ctx.wallet.tree.root(),
	});
	return { words, spend, ext };
}

/** An address shortened for reading: its start and end. */
export const short = (addr: string) => `${addr.slice(0, 16)}…${addr.slice(-6)}`;

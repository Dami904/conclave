"use client";
// The questions new members ask (shown in the docs), and the build fingerprint.
import { useEffect, useState } from "react";

/** The questions, in the order a new member meets them. Each opens on its own. */
export const QUESTIONS: { id: string; title: string; qa: [string, string][] }[] = [
	{
		id: "getting-started",
		title: "Getting started",
		qa: [
			[
				"What is Conclave?",
				"A team wallet on Stellar testnet. Money sits in a private pool; a payment needs as many members' approvals as the team chose when it made the wallet. Outsiders cannot see the balance, who was paid, or who approved.",
			],
			[
				"How do I try it without a team?",
				"Press \"Try it alone\" on the home page. This browser then plays all three members of a 2-of-3 wallet, and a guide on the wallet's page walks you through adding money, cashing out, paying another team and seeing what outsiders saw. It is for trying only: a real wallet puts each share on a different person's device.",
			],
			[
				"XLM or USDC?",
				"A wallet holds one asset, chosen when it is made: test XLM, or test USDC (Circle's testnet dollars). Each has its own private pool. A USDC wallet's address starts conclave2.usdc., and every member's device refuses to pay an address for the other asset, because the money would land where the recipient never looks.",
			],
			["Is this real money?", "No. Testnet only, and not audited. Do not use it with anything of value."],
		],
	},
	{
		id: "paying-and-approving",
		title: "Paying and approving",
		qa: [
			[
				"What does approving do?",
				"Your device checks the payment itself (that the notes are the team's, the amounts add up, and it pays what it says), then adds its part of the team's signature. No single device can spend alone.",
			],
			[
				"Why does a payment take a minute?",
				"After enough approvals, the proposer's device makes a zero-knowledge proof in the browser, then the relayer submits it. The circuit files are downloaded once and kept.",
			],
			[
				"What if a member who approved goes quiet?",
				"Once enough members approved, a few of them are picked to sign. If one of them has not signed after 10 minutes, another member who approved steps in with fresh numbers, and the payment goes on.",
			],
			[
				"Can a payment be called off?",
				"Yes, by the member who proposed it, or by as many members as it takes to approve. Calling off asks every member's device to stop; it cannot undo a payment already on its way. A payment also expires after the 1, 6 or 24 hours chosen when it was proposed. Either way it can be proposed again.",
			],
			[
				"What is a batch?",
				"Up to five payments approved together. They go out one after another, each checked and signed as its own payment. Approving the batch approves exactly that list, nothing else.",
			],
			[
				"How do I ask someone to pay us?",
				"On Receive, make a payment request: a link or QR code with your address and, if you like, an amount and a note. Their team opens it, and their wallet starts a payment with those details for them to approve.",
			],
		],
	},
	{
		id: "privacy",
		title: "Privacy",
		qa: [
			[
				"What can others see?",
				"Deposits and cash-outs show their amount and the Stellar account. Payments inside the pool hide amount and recipient. The relay that carries team messages sees only sealed bytes, their sizes and times. The full table is on \"What outsiders see\".",
			],
			[
				"Why is our address so long?",
				"It carries a post-quantum encryption key (X25519 together with ML-KEM-1024), so notes stored on the chain today stay private even if quantum computers later break the older algorithms. The app shows a short form; copy the whole address to share it.",
			],
			[
				"Are team messages private?",
				"From our relay, yes: messages, the shared address book and every approval travel sealed, and the relay sees only sizes and times. But anyone who holds the wallet's invite link can read and post, so keep that link private. A direct-chat link gives its two seats to whoever opens it first.",
			],
		],
	},
	{
		id: "devices-and-recovery",
		title: "Devices and recovery",
		qa: [
			[
				"Should I lock this device?",
				"Yes, for a real wallet. A lock seals every wallet on this device with a passkey or a passphrase, so someone using the browser after you cannot open your share.",
			],
			[
				"I lost my device. Now what?",
				"If the wallet needs fewer approvals than it has members, open the wallet's repair link on a new device and read the code to your teammates: enough of them rebuild your share. Otherwise, restore a backup file (Security & recovery).",
			],
			[
				"How do we add or remove someone?",
				"Make a new wallet with the new members, then move the money there (Members & device → Change who is in this wallet). A wallet's members are fixed when it is made.",
			],
		],
	},
];

/** The build fingerprint the site reports (dist/build.json). */
export function BuildMark() {
	const [digest, setDigest] = useState<string>();
	useEffect(() => {
		fetch("/build.json")
			.then((r) => (r.ok ? r.json() : undefined))
			.then((b: { digest?: unknown } | undefined) => setDigest(typeof b?.digest === "string" && /^[0-9a-f]{64}$/.test(b.digest) ? b.digest : undefined))
			.catch(() => setDigest(undefined));
	}, []);
	return (
		<code className="build-mark" title={digest}>
			{digest ? digest.slice(0, 16) : "unknown (a development build)"}
		</code>
	);
}

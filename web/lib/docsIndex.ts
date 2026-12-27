// The docs' table of contents: every article, its sections (the "On this page" list) and the words search looks at.
// The articles' text lives in web/components/docs/; each one renders exactly the sections listed here.

export type Audience = "use" | "build";

export interface DocMeta {
	slug: string;
	title: string;
	/** One line under the title, and on its card. */
	summary: string;
	audience: Audience;
	sections: { id: string; title: string }[];
	/** Extra words people search for that the titles do not say. */
	keywords: string;
}

export const DOCS: DocMeta[] = [
	{
		slug: "first-steps",
		title: "First steps",
		summary: "What Conclave is, and the three ways in: try it alone, make a team wallet, or join one.",
		audience: "use",
		sections: [
			{ id: "what", title: "What Conclave is" },
			{ id: "alone", title: "Try it alone" },
			{ id: "create", title: "Make a team wallet" },
			{ id: "join", title: "Join with an invite" },
			{ id: "need", title: "What you need" },
		],
		keywords: "start begin demo guide invite link testnet browser account signup",
	},
	{
		slug: "members",
		title: "Members and the rule",
		summary: "Seats, key shares and the number of approvals a payment needs.",
		audience: "use",
		sections: [
			{ id: "shares", title: "One share per device" },
			{ id: "rule", title: "The rule: how many must approve" },
			{ id: "codes", title: "Why members compare codes" },
			{ id: "change", title: "Changing who is in" },
		],
		keywords: "threshold seat key frost team add remove member quorum",
	},
	{
		slug: "paying",
		title: "Paying and approving",
		summary: "Proposing a payment, pressing your seal, and what happens until it is sent.",
		audience: "use",
		sections: [
			{ id: "kinds", title: "Three kinds of payment" },
			{ id: "approve", title: "What approving does" },
			{ id: "send", title: "Signing, the proof and sending" },
			{ id: "expire", title: "Expiry and calling off" },
			{ id: "batches", title: "Batches" },
		],
		keywords: "propose approve seal sign proof relayer cancel expire batch send stand-in quiet",
	},
	{
		slug: "receiving",
		title: "Receiving and cashing out",
		summary: "Your wallet's address, payment requests, adding test money and taking it out.",
		audience: "use",
		sections: [
			{ id: "address", title: "Your receive address" },
			{ id: "requests", title: "Asking to be paid" },
			{ id: "add", title: "Adding test money" },
			{ id: "cash-out", title: "Cashing out" },
			{ id: "assets", title: "XLM or USDC" },
		],
		keywords: "address qr request deposit withdraw faucet usdc xlm trustline asset pool",
	},
	{
		slug: "messages",
		title: "Messages and contacts",
		summary: "The team room, talk about one payment, direct chats and address books.",
		audience: "use",
		sections: [
			{ id: "room", title: "The team's room" },
			{ id: "threads", title: "Talking about a payment" },
			{ id: "direct", title: "Direct chats" },
			{ id: "books", title: "Address books" },
		],
		keywords: "chat message room thread contact address book dm sealed",
	},
	{
		slug: "security",
		title: "Keeping your share safe",
		summary: "Locking this device, backup files, and repairing a lost device with your teammates.",
		audience: "use",
		sections: [
			{ id: "lock", title: "Lock this device" },
			{ id: "backup", title: "Backup files" },
			{ id: "repair", title: "A lost device" },
			{ id: "too-many", title: "When too many shares are lost" },
		],
		keywords: "lost device repair backup restore lock passkey passphrase recovery stolen phone",
	},
	{
		slug: "privacy",
		title: "What outsiders see",
		summary: "What the chain, our servers and your teammates can and cannot learn.",
		audience: "use",
		sections: [
			{ id: "table", title: "Inside the pool and at its edges" },
			{ id: "who", title: "Who sees what" },
			{ id: "connection", title: "Your connection" },
			{ id: "crowd", title: "A small crowd" },
		],
		keywords: "privacy private hidden public ip tor vpn metadata timing anonymous",
	},
	{
		slug: "questions",
		title: "Questions",
		summary: "Short answers to what new members ask most.",
		audience: "use",
		sections: [
			{ id: "getting-started", title: "Getting started" },
			{ id: "paying-and-approving", title: "Paying and approving" },
			{ id: "privacy", title: "Privacy" },
			{ id: "devices-and-recovery", title: "Devices and recovery" },
		],
		keywords: "faq help answers",
	},
	{
		slug: "inside",
		title: "How it works inside",
		summary: "Threshold keys, a signature checked inside a zero-knowledge proof, and a private pool on Stellar.",
		audience: "build",
		sections: [
			{ id: "loop", title: "The loop" },
			{ id: "keys", title: "Threshold keys (FROST)" },
			{ id: "proof", title: "The signature inside the proof" },
			{ id: "pool", title: "The private pool" },
			{ id: "servers", title: "The relay and the relayer" },
			{ id: "pq", title: "Post-quantum sealing" },
		],
		keywords: "architecture frost groth16 circuit zero-knowledge zk snark baby jubjub pool nethermind relay relayer ml-kem ml-dsa quantum",
	},
	{
		slug: "trust",
		title: "Who is trusted with what",
		summary: "Every key and server, what it can do, and what Conclave does not defend.",
		audience: "build",
		sections: [
			{ id: "roles", title: "Keys and roles" },
			{ id: "compromise", title: "If one of them is compromised" },
			{ id: "not-defended", title: "Not defended" },
		],
		keywords: "threat model trust security limitations admin attack compromise audit",
	},
	{
		slug: "verify",
		title: "Check what you are running",
		summary: "The build fingerprint, the contracts on testnet and the proving key.",
		audience: "build",
		sections: [
			{ id: "build", title: "The build fingerprint" },
			{ id: "contracts", title: "The contracts on testnet" },
			{ id: "keys", title: "The proving key" },
			{ id: "source", title: "Source and licences" },
		],
		keywords: "verify build fingerprint contracts testnet explorer ceremony proving key source licence open",
	},
];

export const docBySlug = (slug: string): DocMeta | undefined => DOCS.find((d) => d.slug === slug);

/** Articles matching every word of the query, best first (title, then section titles, then the rest). All for "". */
export function searchDocs(query: string): DocMeta[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return DOCS;
	const scored = DOCS.map((d) => {
		const title = d.title.toLowerCase();
		const sections = d.sections.map((s) => s.title.toLowerCase()).join(" ");
		const rest = `${d.summary} ${d.keywords}`.toLowerCase();
		let score = 0;
		for (const w of words) {
			const s = (title.includes(w) ? 3 : 0) + (sections.includes(w) ? 2 : 0) + (rest.includes(w) ? 1 : 0);
			if (!s) return { d, score: 0 };
			score += s;
		}
		return { d, score };
	});
	return scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.d);
}

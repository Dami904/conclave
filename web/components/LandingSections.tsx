// The landing page's sections below the hero: what it is built on, what it does, who it is for, how it compares,
// why it is safe (and where it is not yet), common questions, a last call to start, and the site footer.
// Anchors here (#features, #who, #compare, #safety, #faq) are listed in LANDING_ANCHORS (web/lib/route.ts).
import type { ReactNode } from "react";
import { LogoMark } from "./Art";
import { BuildMark, QUESTIONS } from "./Help";

const BUILT_ON = ["Stellar", "Soroban contracts", "Nethermind Private Payments", "FROST threshold signing", "Groth16 proofs", "ML-KEM post-quantum"];

export function BuiltOn() {
	return (
		<section className="built-on" aria-label="Built on">
			<span>Built on</span>
			<ul>
				{BUILT_ON.map((b) => (
					<li key={b}>{b}</li>
				))}
			</ul>
		</section>
	);
}

function SectionHead({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children?: ReactNode }) {
	return (
		<div className="section-head">
			<p className="eyebrow">{eyebrow}</p>
			<h2 id={id}>{title}</h2>
			{children ? <p className="muted">{children}</p> : null}
		</div>
	);
}

/** Small line icons, one per feature, drawn on a 24px grid. */
const ICONS: Record<string, ReactNode> = {
	rule: (
		<>
			<circle cx="6" cy="12" r="3" />
			<circle cx="12" cy="12" r="3" />
			<circle cx="18" cy="12" r="3" className="open" />
		</>
	),
	private: (
		<>
			<rect x="4" y="10" width="16" height="10" rx="3" />
			<path d="M8 10V7a4 4 0 0 1 8 0v3" />
		</>
	),
	assets: (
		<>
			<circle cx="9" cy="12" r="5" />
			<circle cx="15" cy="12" r="5" />
		</>
	),
	batch: (
		<>
			<rect x="4" y="5" width="16" height="4" rx="2" />
			<rect x="4" y="11" width="16" height="4" rx="2" />
			<rect x="4" y="17" width="10" height="3" rx="1.5" />
		</>
	),
	chat: <path d="M5 6h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7l-4 3v-3H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" />,
	request: (
		<>
			<rect x="4" y="4" width="6" height="6" rx="1" />
			<rect x="14" y="4" width="6" height="6" rx="1" />
			<rect x="4" y="14" width="6" height="6" rx="1" />
			<path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2" />
		</>
	),
	inbox: (
		<>
			<path d="M4 13l2.5-7h11L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
			<path d="M4 13h5l1 2h4l1-2h5" />
		</>
	),
	repair: (
		<>
			<rect x="7" y="3" width="10" height="18" rx="2.5" />
			<path d="M10 17h4" />
		</>
	),
};

const FEATURES: { icon: string; title: string; text: string }[] = [
	{ icon: "rule", title: "Your rule, 2 to 9 members", text: "2 of 3, 3 of 5, any threshold of at least 2. Set once, when the wallet is made." },
	{ icon: "private", title: "Private payments", text: "Pay another Conclave wallet. The amount, the recipient and who approved stay off the public record." },
	{ icon: "assets", title: "XLM or USDC", text: "A wallet holds one asset, each in its own private pool on Stellar testnet." },
	{ icon: "batch", title: "Batches", text: "Up to five payments, approved once and sent one after another." },
	{ icon: "chat", title: "Team chat", text: "Talk per wallet and per payment, sealed from the server. Direct chats with anyone by a link." },
	{ icon: "request", title: "Requests and QR codes", text: "Ask to be paid with a link or a QR code, and keep an address book on the device." },
	{ icon: "inbox", title: "One approvals inbox", text: "Everything waiting for you, across every wallet, with optional browser notifications." },
	{ icon: "repair", title: "Lock, back up, repair", text: "A passkey or passphrase seals this device. Lose it, and enough teammates can repair your share." },
];

export function Features() {
	return (
		<section className="land-section" id="features" aria-labelledby="features-title">
			<SectionHead id="features-title" eyebrow="Features" title="Everything a team treasury needs">
				No app to install and no account to make. It runs in the browser, on a phone or a computer.
			</SectionHead>
			<ul className="feature-grid">
				{FEATURES.map((f) => (
					<li key={f.title}>
						<svg className="feature-icon" viewBox="0 0 24 24" aria-hidden="true">
							{ICONS[f.icon]}
						</svg>
						<h3>{f.title}</h3>
						<p>{f.text}</p>
					</li>
				))}
			</ul>
		</section>
	);
}

const USES: { tone: string; title: string; text: string }[] = [
	{ tone: "violet", title: "Grant committees and DAOs", text: "Pay grantees once enough reviewers agree, without publishing who voted for what." },
	{ tone: "lime", title: "Startup treasuries", text: "Founders co-sign spending, and payments between Conclave wallets stay off the public record." },
	{ tone: "coral", title: "Clubs and shared houses", text: "Rent, trips and the kitty: no single person can walk off with it." },
	{ tone: "ink", title: "Families", text: "Shared savings that need two of you to move, kept private from everyone else." },
];

export function UseCases() {
	return (
		<section className="land-section" id="who" aria-labelledby="who-title">
			<div className="section-head">
				<p className="eyebrow">Who it is for</p>
				<h2 id="who-title">Any group that shares money</h2>
			</div>
			<ul className="use-grid">
				{USES.map((u) => (
					<li key={u.title} className={`use ${u.tone}`}>
						<h3>{u.title}</h3>
						<p>{u.text}</p>
					</li>
				))}
			</ul>
		</section>
	);
}

type Cell = { text: string; good?: boolean };
const COMPARE: { row: string; shared: Cell; multisig: Cell; conclave: Cell }[] = [
	{ row: "One person can move the money", shared: { text: "Yes" }, multisig: { text: "No", good: true }, conclave: { text: "No", good: true } },
	{ row: "Outsiders see each amount", shared: { text: "The provider does" }, multisig: { text: "Yes, everyone" }, conclave: { text: "No, for private payments", good: true } },
	{ row: "Outsiders see who approved", shared: { text: "No one approves" }, multisig: { text: "Yes, every signer" }, conclave: { text: "No", good: true } },
	{ row: "Each member checks a payment before signing", shared: { text: "No" }, multisig: { text: "If their wallet shows it" }, conclave: { text: "Yes, rebuilt on each device", good: true } },
	{ row: "Ready for real money", shared: { text: "Depends on the provider" }, multisig: { text: "Yes, on mainnet", good: true }, conclave: { text: "Not yet: testnet, unaudited" } },
];

function CompareCell({ cell, label }: { cell: Cell; label: string }) {
	return (
		<td data-label={label} className={cell.good ? "good" : undefined}>
			{cell.text}
		</td>
	);
}

export function Compare() {
	return (
		<section className="land-section" id="compare" aria-labelledby="compare-title">
			<div className="section-head">
				<p className="eyebrow">How it compares</p>
				<h2 id="compare-title">Shared control, without the public ledger</h2>
				<p className="muted">The two usual ways a team holds money, next to Conclave. The last row is the honest one.</p>
			</div>
			<div className="table-wrap compare-wrap">
				<table className="compare">
					<thead>
						<tr>
							<th scope="col">
								<span className="sr-only">Question</span>
							</th>
							<th scope="col">One shared login</th>
							<th scope="col">On-chain multisig</th>
							<th scope="col" className="ours">
								Conclave
							</th>
						</tr>
					</thead>
					<tbody>
						{COMPARE.map((r) => (
							<tr key={r.row}>
								<th scope="row">{r.row}</th>
								<CompareCell cell={r.shared} label="One shared login" />
								<CompareCell cell={r.multisig} label="On-chain multisig" />
								<CompareCell cell={r.conclave} label="Conclave" />
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}

const SAFETY: { title: string; text: string }[] = [
	{ title: "The key is made together", text: "Devices run a key ceremony (FROST). Each keeps one share; the whole key never exists anywhere." },
	{ title: "Every device checks", text: "Before signing, each device rebuilds the payment from the pool's history and shows it in plain words." },
	{ title: "A blind server", text: "The relay stores sealed, signed documents it cannot read, in write-once slots." },
	{ title: "Post-quantum privacy", text: "Payment notes and key handovers use X25519 combined with ML-KEM-1024." },
];

export function Safety() {
	return (
		<section className="land-section safety" id="safety" aria-labelledby="safety-title">
			<div className="safety-head">
				<p className="eyebrow">Security</p>
				<h2 id="safety-title">Built so no one has to be trusted with everything</h2>
				<p>
					Honest limits: this runs on Stellar testnet with test money, nothing has been audited, and the proving key came from a small ceremony.
				</p>
				<div className="actions">
					<a className="button" href="#docs/trust">
						Who is trusted with what
					</a>
					<a className="button secondary" href="#docs/verify">
						Check what you are running
					</a>
				</div>
			</div>
			<ul className="safety-grid">
				{SAFETY.map((s) => (
					<li key={s.title}>
						<h3>{s.title}</h3>
						<p>{s.text}</p>
					</li>
				))}
			</ul>
		</section>
	);
}

/** Questions a first-time visitor asks, taken from the docs' own list so the two never disagree. */
export const FAQ_PICKS = ["What is Conclave?", "How do I try it without a team?", "XLM or USDC?", "Is this real money?"];

/** The picked questions with their answers; test/docs-index.test.ts fails if a pick no longer matches. */
export function faqPicks(): [string, string][] {
	const all = QUESTIONS.flatMap((g) => g.qa);
	return FAQ_PICKS.map((q) => all.find(([question]) => question === q)).filter((x): x is [string, string] => Boolean(x));
}

export function Faq() {
	const picks = faqPicks();
	return (
		<section className="land-section faq" id="faq" aria-labelledby="faq-title">
			<div className="section-head">
				<p className="eyebrow">Questions</p>
				<h2 id="faq-title">Before you start</h2>
				<p className="muted">
					More in the <a href="#docs/questions">full list of questions</a>.
				</p>
			</div>
			<div className="faq-list">
				{picks.map(([q, a]) => (
					<details key={q}>
						<summary>{q}</summary>
						<p>{a}</p>
					</details>
				))}
			</div>
		</section>
	);
}

export function FinalCta({ busy, onTry }: { busy: boolean; onTry: () => void }) {
	return (
		<section className="final-cta" aria-labelledby="cta-title">
			<div>
				<h2 id="cta-title">See it work in two minutes</h2>
				<p>This browser plays all three members of a demo wallet, on testnet, with test money.</p>
			</div>
			<div className="cta">
				<button type="button" className="big" id="play-alone-again" disabled={busy} onClick={onTry}>
					{busy ? "Setting up…" : "Try it alone"}
				</button>
				<a className="button big secondary" href="#new">
					Create a team wallet
				</a>
			</div>
		</section>
	);
}

const FOOT_LINKS: { title: string; links: [string, string][] }[] = [
	{
		title: "Product",
		links: [
			["Create a team wallet", "#new"],
			["Waiting for you", "#approvals"],
			["Address book", "#contacts"],
			["What outsiders see", "#privacy"],
		],
	},
	{
		title: "Docs",
		links: [
			["First steps", "#docs/first-steps"],
			["Paying and approving", "#docs/paying"],
			["Keeping your share safe", "#docs/security"],
			["Questions", "#docs/questions"],
		],
	},
	{
		title: "Under the hood",
		links: [
			["How it works inside", "#docs/inside"],
			["Who is trusted with what", "#docs/trust"],
			["Check what you are running", "#docs/verify"],
			["Licences", "/licenses/NOTICES.txt"],
		],
	},
];

export function SiteFooter() {
	return (
		<footer className="site-foot">
			<div className="foot-top">
				<div className="foot-brand">
					<a className="wordmark" href="/">
						<LogoMark />
						Conclave
					</a>
					<p>Shared money, private decisions. A team wallet on Stellar.</p>
				</div>
				{FOOT_LINKS.map((col) => (
					<nav key={col.title} aria-label={col.title}>
						<h2>{col.title}</h2>
						<ul>
							{col.links.map(([label, href]) => (
								<li key={href}>
									<a href={href}>{label}</a>
								</li>
							))}
						</ul>
					</nav>
				))}
			</div>
			<div className="foot-bottom">
				<span>Stellar testnet only · nothing here is audited.</span>
				<span>
					Built on Stellar Private Payments (Nethermind) and frost-babyjubjub · Build <BuildMark />
				</span>
			</div>
		</footer>
	);
}

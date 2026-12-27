"use client";
// The landing page, a bento of blocks: what Conclave is and the way in (try it
// alone, create a team wallet, or open an invite), then why it is safe and private.
import { bytesToHex } from "@noble/hashes/utils.js";
import { useEffect, useState } from "react";
import { setupAlone } from "../../src/core/playAlone";
import { RelayClient } from "../../src/core/relayClient";
import { deriveWalletKeys, newWallet } from "../../src/core/seal";
import { walletHref } from "../lib/route";
import { isLocked } from "../lib/vault";
import { type Saved, relayUrl, save, savedWallets, walletCount } from "../lib/wallets";
import { demoName } from "../lib/demoGuide";
import { WalletBadge, Wordmark } from "./Art";
import { BuiltOn, Compare, Faq, Features, FinalCta, Safety, SiteFooter, UseCases } from "./LandingSections";
import { walletLabel } from "./Shell";
import type { AssetCode } from "../../src/core/assets";
import { availableAssets } from "../lib/assets";

const ROWS: { action: string; amount: boolean; to: boolean; who: boolean; toNote?: string }[] = [
	{ action: "Adding money", amount: true, to: true, who: false, toNote: "the pool" },
	{ action: "Paying another team", amount: false, to: false, who: false },
	{ action: "Cashing out", amount: true, to: true, who: false },
];

function Chip({ shown, label }: { shown: boolean; label?: string }) {
	return shown ? <span className="chip public">{label ?? "Public"}</span> : <span className="chip hidden">Hidden</span>;
}

export function PrivacyTable() {
	return (
		<table className="privacy">
			<caption className="sr-only">What outsiders can see on Stellar</caption>
			<thead>
				<tr>
					<th scope="col">On Stellar</th>
					<th scope="col">Amount</th>
					<th scope="col">Recipient</th>
					<th scope="col">Members &amp; approvers</th>
				</tr>
			</thead>
			<tbody>
				{ROWS.map((r) => (
					<tr key={r.action}>
						<th scope="row">{r.action}</th>
						<td data-label="Amount">
							<Chip shown={r.amount} />
						</td>
						<td data-label="Recipient">
							<Chip shown={r.to} label={r.toNote ? `Public (${r.toNote})` : undefined} />
						</td>
						<td data-label="Approvers">
							<Chip shown={r.who} />
						</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

export function Home() {
	const [existing, setExisting] = useState<{ id: string; saved: Saved }[]>([]);
	const [alone, setAlone] = useState<{ busy: boolean; status: string }>({ busy: false, status: "" });
	const assets = availableAssets();
	const [aloneAsset, setAloneAsset] = useState<AssetCode>("XLM");
	useEffect(() => setExisting(savedWallets()), []);
	/** Someone with a wallet here came back to it: their wallets lead, and starting another is secondary. */
	const returning = existing.length > 0 || (isLocked() && walletCount() > 0);

	const playAlone = async () => {
		setAlone({ busy: true, status: "Seating three members…" });
		try {
			const w = newWallet();
			const keys = deriveWalletKeys(w.walletId, w.secret);
			const states = await setupAlone(new RelayClient(relayUrl(), keys), keys, { name: demoName(savedWallets().map((x) => x.saved.state.params?.name ?? ""), aloneAsset), threshold: 2, total: 3, ...(aloneAsset !== "XLM" ? { asset: aloneAsset } : {}) }, (step) =>
				setAlone({ busy: true, status: `${step}…` }),
			);
			const [first, ...rest] = states.sort((a, b) => a.seat! - b.seat!);
			save(w.walletId, { secret: bytesToHex(w.secret), state: first!, alone: rest.map((state) => ({ state })) });
			location.hash = walletHref(w.walletId);
		} catch (e) {
			setAlone({ busy: false, status: `Could not set up: ${(e as Error).message}` });
		}
	};

	return (
		<div className="landing">
			<header className="land-bar">
				<Wordmark />
				<nav aria-label="Site">
					<a className="wide" href="#features">
						Features
					</a>
					<a className="wide" href="#how">
						How it works
					</a>
					<a className="wide" href="#safety">
						Security
					</a>
					<a className="wide" href="#faq">
						FAQ
					</a>
					<a href="#docs">Docs</a>
				</nav>
				<div className="bar-end">
					<span className="testnet">Testnet</span>
					<a className="button" href="#new">
						Create wallet
					</a>
				</div>
			</header>

			<main>
				<div className="bento">
					<section className="tile hero-tile">
						<h1>
							<span>One wallet.</span> <span>Your team decides.</span>
						</h1>
						<p className="lede">Money moves only when enough members approve, each on their own device. Outsiders never see how much, to whom, or who agreed.</p>
						{existing.length ? (
							<nav className="your-wallets" aria-label="Your wallets">
								<h2>Your wallets</h2>
								{existing.map(({ id, saved }) => (
									<a key={id} href={walletHref(id)}>
										<WalletBadge id={id} />
										<b>{saved.state.params?.name || "Joining…"}</b>
										<span>{walletLabel(saved)}</span>
									</a>
								))}
							</nav>
						) : isLocked() && walletCount() ? (
							<nav className="your-wallets" id="locked-wallets" aria-label="Your wallets">
								<h2>Your wallets</h2>
								<a href="#security">
									<b>
										{walletCount()} wallet{walletCount() > 1 ? "s" : ""}, locked
									</b>
									<span>Unlock with your passkey or passphrase</span>
								</a>
							</nav>
						) : null}
						<div className="cta">
							<button type="button" className={returning ? "big secondary" : "big"} id="play-alone" disabled={alone.busy} onClick={playAlone}>
								{alone.busy ? "Setting up…" : "Try it alone, 2 min"}
							</button>
							<a className="button big secondary" href="#new">
								{returning ? "New team wallet" : "Create a team wallet"}
							</a>
						</div>
						{assets.length > 1 ? (
							<fieldset className="asset-choice" disabled={alone.busy}>
								<legend>Try it with</legend>
								{assets.map((a) => (
									<label key={a}>
										<input type="radio" name="alone-asset" value={a} checked={aloneAsset === a} onChange={() => setAloneAsset(a)} /> test {a}
									</label>
								))}
							</fieldset>
						) : null}
						{alone.status ? (
							<p className="status-line" id="alone-status" aria-live="polite">
								{alone.status}
							</p>
						) : null}
						<p className="invite-line">Got an invite link? Open it in this browser and you will join from there.</p>
					</section>

					<section className="tile rule-tile">
						<div>
							<h2>You set the rule</h2>
							<p>2 of 3, 3 of 5: nothing moves until enough members approve, each from their own device.</p>
						</div>
						<ul className="rule-votes" aria-hidden="true">
							<li className="yes">
								<b>A</b>Ada approved
							</li>
							<li className="yes">
								<b>B</b>Bo approved
							</li>
							<li>
								<b>C</b>Cy not needed
							</li>
						</ul>
						<div className="rule-figure" aria-hidden="true">
							<b>2/3</b>
							<span className="sent-chip">Sent</span>
						</div>
					</section>

					<section className="tile key-tile">
						<svg className="shares" viewBox="0 0 64 40" aria-hidden="true">
							<rect x="2" y="12" width="16" height="16" rx="5" />
							<rect x="24" y="12" width="16" height="16" rx="5" />
							<rect x="46" y="12" width="16" height="16" rx="5" />
						</svg>
						<div>
							<h2>No one holds the key</h2>
							<p>Each device keeps one share. The whole key never exists, not even with us.</p>
						</div>
					</section>

					<section className="tile hidden-tile">
						<div className="redacted" aria-hidden="true">
							<span>
								amount <i />
							</span>
							<span>
								to <i className="long" />
							</span>
						</div>
						<div>
							<h2>Hidden on chain</h2>
							<p>A zero-knowledge proof carries each payment. Amount, recipient and approvers stay private.</p>
						</div>
					</section>

					<section className="tile browser-tile">
						<svg className="browser-icon" viewBox="0 0 48 36" aria-hidden="true">
							<rect x="2" y="2" width="44" height="32" rx="6" />
							<path d="M2 11h44" />
							<circle cx="8" cy="6.5" r="1.6" />
							<circle cx="13" cy="6.5" r="1.6" />
						</svg>
						<div>
							<h2>Just a browser</h2>
							<p>No app, no account, no email. Open a link on a phone or a computer and you are in.</p>
						</div>
					</section>
				</div>

				<BuiltOn />

				<section className="land-section" id="how" aria-labelledby="how-title">
					<div className="section-head">
						<p className="eyebrow">How it works</p>
						<h2 id="how-title">Three steps, and the money stays private</h2>
					</div>
					<ol className="steps">
						<li>
							<b>1</b>
							<h3>Invite your team</h3>
							<p>Send each member a link. Their devices make the key together and check each other's codes.</p>
						</li>
						<li>
							<b>2</b>
							<h3>Propose a payment</h3>
							<p>Anyone can. Each device rebuilds it and shows it in plain words before you approve.</p>
						</li>
						<li>
							<b>3</b>
							<h3>Approve, and it's sent</h3>
							<p>Once enough say yes, a proof made in your browser sends it privately on Stellar.</p>
						</li>
					</ol>
				</section>

				<Features />

				<section className="land-section" aria-labelledby="outsiders">
					<div className="section-head">
						<p className="eyebrow">Privacy</p>
						<h2 id="outsiders">What outsiders see</h2>
						<p className="muted">Money enters and leaves through ordinary Stellar accounts, so those two ends are public. Who is in the team and who approved stays hidden every time.</p>
					</div>
					<div className="privacy-card">
						<PrivacyTable />
					</div>
				</section>

				<UseCases />
				<Compare />
				<Safety />
				<Faq />
				<FinalCta busy={alone.busy} onTry={playAlone} />
			</main>
			<SiteFooter />
		</div>
	);
}

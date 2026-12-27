"use client";
// Pages outside any one wallet: create a wallet, what outsiders see, and the
// approvals inbox across every wallet on this device.
import { SetUpLock, useVault } from "./Lock";
import { bytesToHex } from "@noble/hashes/utils.js";
import { type ReactNode, useEffect, useState } from "react";
import { xlm } from "../../src/core/proposal";
import { newWallet } from "../../src/core/seal";
import { MAX_MEMBERS, startCreator } from "../../src/core/setup";
import { walletHref } from "../lib/route";
import { save } from "../lib/wallets";
import { WalletBadge } from "./Art";
import { PrivacyTable } from "./Home";
import { useInbox } from "./Shell";
import type { AssetCode } from "../../src/core/assets";
import { availableAssets } from "../lib/assets";

/** from..to, inclusive. */
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, k) => from + k);

export function PageHead({ title, badge, children }: { title: string; badge?: string; children?: ReactNode }) {
	return (
		<header className="page-head">
			<div className="title">
				{badge ? <WalletBadge id={badge} /> : null}
				<h1>{title}</h1>
			</div>
			{children}
		</header>
	);
}

/** Where someone is in a multi-step task: done steps ticked, the current one marked. */
export function Stepper({ label, steps, at }: { label: string; steps: readonly string[]; at: number }) {
	return (
		<ol className="stepper" aria-label={label}>
			{steps.map((s, k) => (
				<li key={s} data-n={k + 1} className={k < at ? "done" : k === at ? "now" : undefined} aria-current={k === at ? "step" : undefined}>
					{s}
				</li>
			))}
		</ol>
	);
}

/** Making a team wallet: the lock, then the name and rule, then inviting the team (on the wallet's page). */
export const CREATE_STEPS = ["Lock this device", "Name and rule", "Invite your team"] as const;

/** Anything after # that is no page of ours: usually a link cut off when it was pasted. */
export function BrokenLink() {
	return (
		<>
			<PageHead title="This link does not work" />
			<div className="card">
				<p>
					Nothing in Conclave answers to this address. Links here are long, and chat apps sometimes cut or wrap them: ask the person who sent
					it to send it again, whole, or open it on the device where it was made.
				</p>
				<div className="actions">
					<a className="button" href="/">
						Back to the start
					</a>
					<a className="button secondary" href="#docs/questions">
						Questions
					</a>
				</div>
			</div>
		</>
	);
}

export function Create() {
	const [name, setName] = useState("");
	const [walletName, setWalletName] = useState("");
	const [total, setTotal] = useState(3);
	const [threshold, setThreshold] = useState(2);
	const assets = availableAssets();
	const [asset, setAsset] = useState<AssetCode>("XLM");
	const [error, setError] = useState("");
	useEffect(() => setThreshold((t) => Math.min(Math.max(t, 2), total)), [total]);
	const vault = useVault();
	if (!vault.exists) {
		return (
			<>
				<PageHead title="Create a team wallet" />
				<Stepper label="Steps to a team wallet" steps={CREATE_STEPS} at={0} />
				<SetUpLock why="Your share of the new wallet's key will live in this browser, so seal it first. It takes a few seconds." />
			</>
		);
	}

	const create = () => {
		try {
			const w = newWallet();
			const state = startCreator(w.walletId, name.trim() || "Member", { name: walletName.trim(), threshold, total, ...(asset !== "XLM" ? { asset } : {}) });
			save(w.walletId, { secret: bytesToHex(w.secret), state });
			location.hash = walletHref(w.walletId);
		} catch (e) {
			setError((e as Error).message);
		}
	};

	return (
		<>
			<PageHead title="Create a team wallet" />
			<Stepper label="Steps to a team wallet" steps={CREATE_STEPS} at={1} />
			<div className="grid wide-narrow">
				<div className="card">
					<label htmlFor="my-name">Your name <span className="muted">(shown to teammates)</span></label>
					<input id="my-name" maxLength={24} placeholder="e.g. Alice" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
					<label htmlFor="wallet-name">Wallet name</label>
					<input id="wallet-name" maxLength={40} placeholder="e.g. Studio budget" autoComplete="off" value={walletName} onChange={(e) => setWalletName(e.target.value)} />
					<div className="row">
						<div>
							<label htmlFor="total">Members</label>
							<select id="total" value={total} onChange={(e) => setTotal(Number(e.target.value))}>
								{range(2, MAX_MEMBERS).map((n) => (
									<option key={n} value={n}>
										{n}
									</option>
								))}
							</select>
						</div>
						<div>
							<label htmlFor="threshold">Approvals needed</label>
							<select id="threshold" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))}>
								{range(2, total).map((n) => (
									<option key={n} value={n}>
										{n}
									</option>
								))}
							</select>
						</div>
					</div>
					{assets.length > 1 ? (
						<>
							<label htmlFor="asset">The wallet holds</label>
							<select id="asset" value={asset} onChange={(e) => setAsset(e.target.value as AssetCode)}>
								{assets.map((a) => (
									<option key={a} value={a}>
										{a === "USDC" ? "USDC (test dollars)" : "XLM"}
									</option>
								))}
							</select>
						</>
					) : null}
					<p className="hint">
						Any {threshold} of the {total} members can spend together, so the wallet survives losing {total - threshold} device{total - threshold === 1 ? "" : "s"}.
						The members, the rule and the asset are fixed: to change them later, you make a new wallet and move the money.
					</p>
					<div className="actions">
						<button type="button" onClick={create}>
							Create and get the invite link
						</button>
					</div>
					{error ? (
						<p className="notice error" role="alert">
							{error}
						</p>
					) : null}
				</div>
				<div className="card flat">
					<h2>What happens next</h2>
					<p className="muted">You get one invite link to send each teammate privately. When everyone has joined, you read short codes to each other to be sure nobody else took a seat, and then the devices make the key together.</p>
				</div>
			</div>
		</>
	);
}

export function Privacy() {
	return (
		<>
			<PageHead title="What outsiders see" />
			<div className="card">
				<p>
					Conclave keeps the team's money in Stellar's private pool (Stellar Private Payments, by Nethermind). Inside the pool, a payment shows up
					on chain as a proof and two sealed notes: nobody outside the two teams learns the amount or who was paid, and nobody learns who in
					the team approved, because the team signs as one.
				</p>
				<PrivacyTable />
				<h2 className="after-table">Who sees what</h2>
				<dl className="facts">
					<dt>Stellar</dt>
					<dd>That the pool was used, when, and the public ends: money coming in from the faucet and money cashed out to an account.</dd>
					<dt>Our relay</dt>
					<dd>Sealed, padded documents and their timing. Never names, amounts, addresses or keys: those are encrypted with the wallet's secret, which stays in the invite link.</dd>
					<dt>Our relayer</dt>
					<dd>It submits the team's proof and pays the fee. It sees the proof and the sealed notes, like everyone on Stellar.</dd>
					<dt>Your teammates</dt>
					<dd>Everything about the shared wallet, except your key share.</dd>
				</dl>
				<h2>Your connection is not hidden</h2>
				<p>
					Sealing hides what you say, not that you are online. Our relay, our relayer and the Stellar server this page reads from all see your IP
					address and when you connect, as any website does. Members who connect together around a payment can be linked by that timing. If
					where you connect from must stay private, open Conclave through Tor or a VPN you trust.
				</p>
				<p className="muted">The full list of what is and is not protected is in the project's threat model and limitations documents.</p>
			</div>
		</>
	);
}

const KIND_WORDS = { deposit: "Add", pay: "Pay privately", withdraw: "Cash out" } as const;

export function Approvals() {
	const inbox = useInbox();
	const total = inbox?.reduce((n, w) => n + w.items.length, 0) ?? 0;
	return (
		<>
			<PageHead title="Waiting for you" />
			{!inbox ? (
				<div className="card">
					<p className="muted">Reading every wallet on this device…</p>
					<div className="working" />
				</div>
			) : null}
			{inbox && !total ? (
				<div className="card empty">
					<h2>Nothing is waiting</h2>
					<p>No wallet on this device has an open payment.</p>
				</div>
			) : null}
			{inbox?.map((w) =>
				w.items.length || w.error ? (
					<section className="card" key={w.walletId} data-inbox-wallet={w.walletId}>
						<div className="page-head">
							<div className="title">
								<WalletBadge id={w.walletId} />
								<h2>{w.name}</h2>
							</div>
						</div>
						{w.error ? <p className="notice warn">Could not read this wallet: {w.error}</p> : null}
						<ul className="list">
							{w.items.map((x) => (
								<li key={x.id} data-inbox={x.id}>
									<div className="grow">
										<b>
											{x.kind ? KIND_WORDS[x.kind] : "A payment"} {x.amount !== undefined ? xlm(x.amount, w.asset) : ""}
										</b>{" "}
										<span className="muted">proposed by {x.byName}</span>
										{x.memo ? <span className="memo-line">{x.memo}</span> : null}
										<span className="muted">
											{" "}
											· {x.approvals.length} of {x.threshold} approvals
										</span>
									</div>
									{x.needsMe ? <span className="badge wait">your seal</span> : <span className="badge off">waiting on others</span>}
									<a className="button secondary" href={walletHref(w.walletId, "payment", x.id)}>
										Open
									</a>
								</li>
							))}
						</ul>
					</section>
				) : null,
			)}
			{total ? <p className="muted">This list shows what the proposer wrote. Your device checks each payment for itself when you open it, before you can approve.</p> : null}
		</>
	);
}

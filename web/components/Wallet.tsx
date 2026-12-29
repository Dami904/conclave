"use client";
// A ready wallet, in pages: overview, new payment, a payment, activity, receive,
// members. One set of runners per wallet lives here across the pages; only one
// tab per wallet may sign (Web Locks), others only show.
import { PROOF_STEPS, checkCode, outsidersSee, pageTitle, proofStep, splitWords, timeLeft } from "../lib/paymentWords";
import { ChatRoom } from "../../src/core/chat";
import { ChatPanel } from "./Chat";
import { formatPayRequest } from "../../src/core/payRequest";
import { Qr } from "./Qr";
import { dropRequest, peekRequest } from "../lib/payRequest";
import { hexToBytes } from "@noble/hashes/utils.js";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SignerState } from "../../src/core/approval";
import { MAX_BATCH } from "../../src/core/batch";
import { formatReceiveAddress, parseReceiveAddress } from "../../src/core/noteBox";
import { DEFAULT_EXPIRY, type ExpiryChoice, type Intent, MAX_MEMO, short, xlm } from "../../src/core/proposal";
import { type AssetCode, assetOf, parseAmount } from "../../src/core/assets";
import type { SetupSession } from "../../src/core/setupSession";
import { type ProposalStatus, type WalletSnapshot, WalletRunner } from "../../src/core/walletRunner";
import { hasher, latestLedger, poolEngine, prove, relayerAddress, warmProver } from "../lib/engine";
import { memberNames } from "../lib/names";
import { type WalletPage, walletHref } from "../lib/route";
import { type Contact, nameFor } from "../../src/core/contacts";
import { MAX_SHARED, type SharedContact, removeShared, shareContact, sharedBook } from "../../src/core/sharedBook";
import { holdSigningLock } from "../lib/signingLock";
import { hasVault } from "../lib/vault";
import { type Draft, dropDraft, loadDraft, saveDraft } from "../lib/drafts";
import { type DemoStep, demoSteps } from "../lib/demoGuide";
import { type LoadStep, loadProgress, progressText } from "../lib/loadProgress";
import { device, forgetDemoWallet, relayUrl } from "../lib/wallets";
import { useContacts } from "./AddressBook";
import { Seal, type SealState, Sent } from "./Art";
import { PageHead } from "./Pages";

const POLL_MS = 4000;
const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";
const LEDGER_SECONDS = 5;

export interface WalletProps {
	walletId: string;
	session: SetupSession;
	signer: SignerState;
	persistSigner: (s: SignerState) => void;
	/** Play alone (demo only): the other members, run in this same tab. */
	alone?: { session: SetupSession; signer: SignerState; persistSigner: (s: SignerState) => void }[];
	/** Reads the signer states from storage again (for a tab that starts signing later). */
	reload?: () => { signer: SignerState; alone?: { signer: SignerState }[] };
	sub: WalletPage;
	arg?: string;
	/** The wallet secret (hex), for the team's chat rooms. */
	secret?: string;
	/** This wallet's invite link (secret part after #), for making repair links. */
	invite?: string;
}



/** "about 3 h ago" from a ledger number, at 5 s a ledger. */
function ago(now: number, ledger: number): string {
	const s = Math.max(0, (now - ledger) * LEDGER_SECONDS);
	if (s < 90) return "just now";
	if (s < 5400) return `${Math.round(s / 60)} min ago`;
	if (s < 129600) return `${Math.round(s / 3600)} h ago`;
	return `${Math.round(s / 86400)} d ago`;
}

type Runners = { me: WalletRunner; others: { runner: WalletRunner; name: string; seat: number }[] };
type Act = (fn: () => Promise<unknown>, done: string) => Promise<boolean>;

/** What one payment's state is, in one word, for lists. */
function statusOf(p: ProposalStatus): { cls: string; word: string } {
	if (p.sent) return { cls: "sent", word: "Sent" };
	if (p.cancelled) return { cls: "off", word: "Called off" };
	if (p.expired) return { cls: "off", word: "Expired" };
	if (p.refused) return { cls: "bad", word: "Refused" };
	if (p.note?.startsWith("This was already")) return { cls: "sent", word: "Carried out" };
	return { cls: "open", word: `${Math.min(p.approvals.length, p.threshold)} of ${p.threshold}` };
}
const isOpen = (p: ProposalStatus) => !p.sent && !p.refused && !p.cancelled && !p.note?.startsWith("This was already");

export function Wallet(props: WalletProps) {
	const { session } = props;
	const s = session.state;
	const total = s.params?.total ?? 0;
	const threshold = s.params?.threshold ?? 0;
	// The pool this wallet lives in, fixed when it was made (older wallets: XLM).
	const asset = assetOf(s.params);
	const [snap, setSnap] = useState<WalletSnapshot>();
	const [canSign, setCanSign] = useState<boolean>();
	const [error, setError] = useState("");
	const [flash, setFlash] = useState("");
	const [acting, setActing] = useState(false);
	const [names, setNames] = useState<Map<number, string>>(() => new Map([[s.seat!, s.myName]]));
	/** Payments this tab saw go from open to sent: they get the "Payment sent" banner. */
	const [justSent, setJustSent] = useState<Set<string>>(() => new Set());
	const ownContacts = useContacts();
	const [shared, setShared] = useState<SharedContact[]>([]);
	// This device's names first; the team's shared entries fill in the rest.
	const contacts = useMemo(() => [...ownContacts, ...shared.filter((x) => !ownContacts.some((o) => o.address === x.address))], [ownContacts, shared]);
	const openBefore = useRef<Set<string>>(new Set());
	const runners = useRef<Runners>(undefined);
	const busy = useRef(false);
	/** A refresh was asked for while one was running: run another when it ends. */
	const again = useRef(false);
	const stopped = useRef(false);

	const tick = useCallback(async (): Promise<void> => {
		const r = runners.current;
		if (!r) return;
		if (busy.current) {
			again.current = true;
			return;
		}
		busy.current = true;
		again.current = false;
		try {
			let next = await r.me.tick();
			// Play alone: the other members' devices check and sign too.
			for (const o of r.others) await o.runner.tick();
			if (r.others.length) next = await r.me.tick();
			if (stopped.current) return;
			const sentNow = next.proposals.filter((p) => p.sent && openBefore.current.has(p.id)).map((p) => p.id);
			if (sentNow.length) setJustSent((prev) => new Set([...prev, ...sentNow]));
			openBefore.current = new Set(next.proposals.filter(isOpen).map((p) => p.id));
			setSnap(next);
			setNames(memberNames(session.docs));
			setShared(sharedBook(session.docs));
			setError("");
		} catch (e) {
			setError(`Could not refresh: ${(e as Error).message}`);
			console.error("wallet refresh failed", e);
		} finally {
			busy.current = false;
		}
		// The member's own action asked for this refresh: do not drop it.
		if (again.current && !stopped.current) return tick();
	}, [session]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: one set of runners per wallet; they hold the signer state from here on.
	useEffect(() => {
		stopped.current = false;
		const abort = new AbortController();
		let engine: ReturnType<typeof poolEngine>;
		try {
			engine = poolEngine(asset);
		} catch (e) {
			setError(`This wallet holds ${asset}, and this app has no ${asset} pool: ${(e as Error).message}`);
			return;
		}
		const deps = {
			hasher, history: engine.history, latestLedger, relayerAddress, prove, submit: engine.submit, reader: engine.reader, resetHistory: engine.resetHistory,
			pool: engine.pool, token: engine.token, asset,
		};
		const start = (sign: boolean) => {
			// Signer state is read again from storage: the other tab may have changed it.
			const fresh = props.reload?.() ?? props;
			runners.current = {
				me: new WalletRunner(session, fresh.signer, props.persistSigner, deps, sign),
				others: (props.alone ?? []).map((o, k) => ({
					runner: new WalletRunner(o.session, fresh.alone?.[k]?.signer ?? o.signer, o.persistSigner, deps, sign),
					name: o.session.state.myName,
					seat: o.session.state.seat!,
				})),
			};
			setCanSign(sign);
		};
		void (async () => {
			const sign = await holdSigningLock(
				navigator.locks,
				// Per device namespace too: `?device=` tabs act as separate devices, like their storage.
				`conclave-sign-${device()}-${props.walletId}`,
				() => {
					if (stopped.current) return;
					start(true);
					void tick();
				},
				abort.signal,
			);
			if (stopped.current) return;
			start(sign);
			await tick();
		})();
		const timer = setInterval(() => void tick(), POLL_MS);
		return () => {
			stopped.current = true;
			abort.abort();
			clearInterval(timer);
		};
	}, [props.walletId]);

	// A confirmation belongs to the page it was given on: clear it when the page changes.
	// biome-ignore lint/correctness/useExhaustiveDependencies: clearing on page change is the point
	useEffect(() => setFlash(""), [props.sub, props.arg]);

	// A confirmation like "waiting for the others" goes stale: show it for a few seconds.
	useEffect(() => {
		if (!flash) return;
		const t = setTimeout(() => setFlash(""), 8000);
		return () => clearTimeout(t);
	}, [flash]);

	const act: Act = async (fn, done) => {
		if (acting) return false;
		setActing(true);
		let ok = false;
		try {
			await fn();
			ok = true;
			setError("");
		} catch (e) {
			// The full error, with what was being done, for the console; the message for the page.
			console.error("wallet action failed", { wallet: props.walletId, action: done, error: e });
			setError((e as Error).message);
		} finally {
			setActing(false);
		}
		if (ok) setFlash(done);
		await tick();
		return ok;
	};

	// An open payment this device can sign: load the circuit files now, not when signing starts.
	const signable = Boolean(canSign && snap?.open);
	useEffect(() => {
		if (signable) warmProver();
	}, [signable]);

	const nameOf = (seat: number) => names.get(seat) ?? `Seat ${seat}`;
	const alone = Boolean(props.alone);
	const chat = useMemo(
		() =>
			props.secret && s.seat
				? new ChatRoom(relayUrl(), props.walletId, hexToBytes(props.secret), { seat: s.seat, signSecret: hexToBytes(s.signSecret) }, (seat) => session.seatKeysOf(seat))
				: undefined,
		[props.secret, props.walletId, s.seat, s.signSecret, session],
	);
	const ctx: Ctx = {
		walletId: props.walletId,
		asset,
		snap,
		total,
		threshold,
		mySeat: s.seat!,
		myName: s.myName,
		alone,
		canAct: Boolean(canSign) && !acting,
		acting,
		nameOf,
		act,
		runners: runners.current,
		justSent,
		contacts,
		chat,
	};

	const titles: Record<WalletPage, string> = {
		overview: s.params?.name || "Wallet",
		pay: "New payment",
		payment: (() => {
			const p = snap?.proposals.find((x) => x.id === props.arg);
			const name = p?.to ? nameFor(contacts, p.to) : undefined;
			return pageTitle(p?.words, p?.to && name ? { address: p.to, name } : undefined);
		})(),
		activity: "Activity",
		receive: "Receive",
		members: "Members & device",
		messages: "Messages",
	};
	const title = titles[props.sub];

	return (
		<>
			<PageHead title={title} badge={props.walletId}>
				{props.sub !== "pay" && snap && !snap.open && canSign ? (
					<a className="button" href={walletHref(props.walletId, "pay")} id="new-payment">
						New payment
					</a>
				) : null}
			</PageHead>
			{alone && props.sub === "overview" ? (
				<div className="demo-banner" id="demo-banner">
					<p>
						<b>Demo wallet.</b> This browser plays all {total} members, so it can spend alone. Fine for trying it; a real wallet keeps each share
						on its own member's device.
					</p>
				</div>
			) : null}
			{canSign === false ? (
				<div className="notice warn" role="status">
					This wallet is open in another tab. Approve and send from that tab; this one only shows.
				</div>
			) : null}
			{error ? (
				<div className="notice error" id="error" role="alert">
					{error}
				</div>
			) : null}
			{flash ? (
				<div className="notice ok" id="flash" role="status">
					{flash}
				</div>
			) : null}
			{props.sub === "overview" ? <Overview {...ctx} /> : null}
			{props.sub === "pay" ? (
				<>
					<Propose {...ctx} />
					<PlanBatch {...ctx} />
				</>
			) : null}
			{props.sub === "payment" ? <PaymentPage {...ctx} id={props.arg ?? ""} /> : null}
			{props.sub === "activity" ? <Activity {...ctx} /> : null}
			{props.sub === "receive" ? <Receive {...ctx} /> : null}
			{props.sub === "messages" ? (
				<ChatPanel room={chat} nameOf={nameOf} mySeat={s.seat!} threadHref={(id) => walletHref(props.walletId, "payment", id)} title="The team's room" />
			) : null}
			{props.sub === "members" ? (
				<>
					<Members {...ctx} session={session} invite={props.invite} />
					<TeamBook c={ctx} session={session} shared={shared} onChange={tick} />
					<ChangeMembers {...ctx} />
				</>
			) : null}
			<div className="tabbar-space" aria-hidden="true" />
			<nav className="tabbar" aria-label="This wallet">
				{(
					[
						["Wallet", walletHref(props.walletId), props.sub === "overview" || props.sub === "payment"],
						["Pay", walletHref(props.walletId, "pay"), props.sub === "pay"],
						["Activity", walletHref(props.walletId, "activity"), props.sub === "activity"],
						["Messages", walletHref(props.walletId, "messages"), props.sub === "messages"],
					] as const
				).map(([label, href, here]) => (
					<a key={label} href={href} aria-current={here ? "page" : undefined}>
						{label}
					</a>
				))}
			</nav>
		</>
	);
}

interface Ctx {
	walletId: string;
	/** The wallet's asset: every amount on screen is in it. */
	asset: AssetCode;
	snap?: WalletSnapshot;
	total: number;
	threshold: number;
	mySeat: number;
	myName: string;
	alone: boolean;
	canAct: boolean;
	acting: boolean;
	nameOf: (seat: number) => string;
	act: Act;
	runners?: Runners;
	justSent: Set<string>;
	/** This device's address book (names only shown here). */
	contacts: Contact[];
	/** The team's messages (undefined until the wallet is ready). */
	chat?: ChatRoom;
}

const seats = (n: number) => Array.from({ length: n }, (_, k) => k + 1);

/** The first refresh reads the whole pool history: say which step is running, and for how long. */
function Loading() {
	const [step, setStep] = useState<LoadStep | undefined>();
	const [seconds, setSeconds] = useState(0);
	useEffect(() => {
		loadProgress.clear();
		const stop = loadProgress.listen(setStep);
		const t0 = Date.now();
		const timer = setInterval(() => setSeconds(Math.floor((Date.now() - t0) / 1000)), 1000);
		return () => {
			stop();
			clearInterval(timer);
		};
	}, []);
	return (
		<div className="card">
			<p className="muted" aria-live="polite">
				{progressText(step, seconds)}
			</p>
			<div className="working" />
			{seconds >= 20 ? <p className="muted small">The first visit reads every note in the pool; later visits start from this device's copy.</p> : null}
		</div>
	);
}

/**
 * The try-alone path for someone seeing Conclave for the first time (a judge): four steps, each ticked from what the
 * wallet really sent. Each button fills in the payment form; the person still proposes and approves it themselves.
 */
function DemoGuide(c: Ctx) {
	const key = `conclave:guide-hidden:${c.walletId}`;
	const [hidden, setHidden] = useState(() => typeof localStorage !== "undefined" && localStorage.getItem(key) === "1");
	const [problem, setProblem] = useState("");
	if (!c.alone || !c.snap || hidden) return null;
	const steps = demoSteps(c.snap.proposals);
	const start = (d: Draft) => {
		saveDraft(c.walletId, d);
		location.hash = walletHref(c.walletId, "pay");
	};
	const a = c.asset;
	const words: Record<DemoStep["key"], { title: string; body: ReactNode; action?: ReactNode }> = {
		deposit: {
			title: `Add test ${a}`,
			body: <>Propose it, then press <b>Approve as Alice</b> and <b>Approve as Bob</b>. Two seals are enough: the rule is any 2 of 3. Watch the proof being made, then "Payment sent".</>,
			action: (
				<button type="button" onClick={() => start({ kind: "deposit", to: "", amount: "5", memo: "Trying Conclave" })}>
					Fill in: add 5 {a}
				</button>
			),
		},
		withdraw: {
			title: "Cash out to a Stellar account",
			body: <>Cashing out is public: the amount and the account show on Stellar, but not who approved. No account of your own? The form is filled with the relayer's testnet account.</>,
			action: (
				<button
					type="button"
					className="secondary"
					onClick={() =>
						relayerAddress()
							.then((to) => start({ kind: "withdraw", to, amount: "1", memo: "A public cash-out" }))
							.catch((e: unknown) => {
								console.error("could not read the relayer's account", e);
								setProblem(`Could not fetch the relayer's account (${(e as Error).message}). Try again, or open New payment → Cash out and type any Stellar account (G…).`);
							})
					}
				>
					Fill in: cash out 1 {a}
				</button>
			),
		},
		pay: {
			title: "Pay another team privately",
			body: (
				<>
					Open a second demo in a new tab (<b>Try it alone</b> again{a === "USDC" ? ", with test USDC" : ""}), copy its address from <b>Receive</b>,
					and pay it 1 {a} from here. Its wallet finds the money; outsiders see neither the amount nor who was paid.
				</>
			),
			action: (
				<a className="button secondary" href="/" target="_blank" rel="noopener">
					Open a second demo
				</a>
			),
		},
		outsiders: {
			title: "See what outsiders saw",
			body: <>Open the transactions on Stellar. The deposit and the cash-out show their amount and account; the private payment shows only a proof and two sealed notes.</>,
		},
	};
	const done = steps.filter((x) => x.done).length;
	return (
		<section className="card demo-guide" aria-label="Try it in four steps">
			<div className="guide-head">
				<div>
					<p className="eyebrow">{done} of 4 done</p>
					<h2>{done === 4 ? "You have seen it all" : "Try it in four steps"}</h2>
				</div>
				<button
					type="button"
					className="link"
					onClick={() => {
						localStorage.setItem(key, "1");
						setHidden(true);
					}}
				>
					Hide the guide
				</button>
			</div>
			{problem ? (
				<p className="notice error" role="alert">
					{problem}
				</p>
			) : null}
			<ol className="guide-steps">
				{steps.map((x) => {
					const w = words[x.key];
					return (
						<li key={x.key} className={x.done ? "done" : x.next ? "next" : ""} data-step={x.key}>
							<span className="mark" aria-hidden="true">
								{x.done ? "✓" : ""}
							</span>
							<div>
								<h3>
									{w.title}
									{x.done ? <span className="sr-only"> (done)</span> : null}
								</h3>
								<p className="muted">{w.body}</p>
								{x.tx ? (
									<a href={`${EXPLORER}${x.tx}`} target="_blank" rel="noopener noreferrer">
										See it on Stellar
									</a>
								) : null}
								{x.key === "outsiders" && x.txs?.length ? (
									<ul className="tx-links">
										{x.txs.map((t) => (
											<li key={t}>
												<a className="mono" href={`${EXPLORER}${t}`} target="_blank" rel="noopener noreferrer">
													{t.slice(0, 10)}…
												</a>
											</li>
										))}
									</ul>
								) : null}
								{x.next && w.action ? <div className="actions">{w.action}</div> : null}
							</div>
						</li>
					);
				})}
			</ol>
		</section>
	);
}

function Overview(c: Ctx) {
	const { snap } = c;
	const open = snap?.proposals.find(isOpen);
	const recent = [...(c.justSent)].map((id) => snap?.proposals.find((p) => p.id === id)).filter((p): p is ProposalStatus => Boolean(p));
	// In a demo with nothing in it yet, the guide already says what to do first.
	const empty = !!snap && !snap.proposals.length && !snap.received.length;
	return (
		<>
			<div className="kpis">
				<div className="kpi balance">
					<span className="label">Private balance</span>
					{snap ? (
						<span className="value" id="balance">
							{xlm(snap.balance, c.asset).replace(` ${c.asset}`, "")}
							<small>{c.asset}</small>
						</span>
					) : (
						<span className="value">
							<span className="skeleton" />
							<span className="sr-only">Loading balance</span>
						</span>
					)}
					<span className="foot">Visible only to the members</span>
				</div>
				<div className="kpi">
					<span className="label">Waiting for approval</span>
					<span className="value">{snap ? (open ? statusOf(open).word : "None") : "…"}</span>
					<span className="foot">{open ? "One payment, shown below." : "Nothing is waiting."}</span>
				</div>
				<div className="kpi">
					<span className="label">The rule</span>
					<span className="value">
						{c.threshold} of {c.total}
					</span>
					<div className="seals" aria-hidden="true">
						{/* Names arrive with the first refresh: until then, blank dots rather than seat numbers. */}
						{seats(c.total).map((seat) => (c.snap ? <Seal key={seat} letter={c.nameOf(seat)} state="pressed" /> : <span key={seat} className="seal-blank" />))}
					</div>
				</div>
			</div>
			{recent.map((p) => (
				<Sent key={p.id} title="Payment sent">
					<p>
						{p.words} <a href={walletHref(c.walletId, "payment", p.id)}>See the receipt</a>
					</p>
				</Sent>
			))}
			{open ? <ProposalCard c={c} p={open} /> : null}
			<DemoGuide {...c} />
			<Batches {...c} />
			{!snap ? <Loading /> : null}
			{snap && !(c.alone && empty) ? (
				<section className="card">
					<div className="page-head">
						<h2>Recent</h2>
						<a href={walletHref(c.walletId, "activity")}>All activity</a>
					</div>
					<Ledger c={c} limit={6} />
				</section>
			) : null}
		</>
	);
}

/** Payments and money received, newest first. */
function Ledger({ c, limit }: { c: Ctx; limit?: number }) {
	const snap = c.snap!;
	type Row = { key: string; ledger: number; el: ReactNode };
	const rows: Row[] = [
		...snap.proposals.map((p): Row => {
			const st = statusOf(p);
			const at = p.proposedAt ?? 0;
			// Only money that moved gets a sign; a called-off or open payment shows the amount alone.
			const sign = !p.sent ? "" : p.kind === "deposit" ? "+ " : "− ";
			return {
				key: p.id,
				ledger: at,
				el: (
					<tr key={p.id} data-row={p.id} className={st.cls === "off" ? "dim" : undefined}>
						<td className="when">{at ? ago(snap.ledger, at) : ""}</td>
						<td>
							<a href={walletHref(c.walletId, "payment", p.id)}>{p.words ?? "A payment this device could not read"}</a>
							{nameFor(c.contacts, p.to) ? <span className="muted"> · {nameFor(c.contacts, p.to)}</span> : null}
							{p.memo ? <span className="memo-line">{p.memo}</span> : null}
						</td>
						<td>
							<span className={`status ${st.cls}`}>{st.word}</span>
						</td>
						<td className={p.sent && p.kind === "deposit" ? "amt in" : "amt"}>{p.words ? `${sign}${amountOf(p)}` : ""}</td>
					</tr>
				),
			};
		}),
		...snap.received.map(
			(r): Row => ({
				key: `r${r.index}`,
				ledger: r.ledger,
				el: (
					<tr key={`r${r.index}`} data-received={r.index}>
						<td className="when">{ago(snap.ledger, r.ledger)}</td>
						<td>
							Received privately <span className="muted">· sender hidden</span>
						</td>
						<td>
							<span className="status sent">Received</span>
						</td>
						<td className="amt in">+ {xlm(r.amount, c.asset)}</td>
					</tr>
				),
			}),
		),
	].sort((a, b) => b.ledger - a.ledger);
	if (!rows.length) {
		return (
			<div className="empty">
				<h2>Nothing yet</h2>
				<p>{c.alone ? `Start by adding some test ${c.asset}, then approve it as two members.` : "Propose a payment. Nothing moves until enough members approve."}</p>
			</div>
		);
	}
	return (
		<table className="ledger" id="received">
			<thead>
				<tr>
					<th className="when">When</th>
					<th>What</th>
					<th>State</th>
					<th className="amt">Amount</th>
				</tr>
			</thead>
			<tbody>{rows.slice(0, limit ?? rows.length).map((r) => r.el)}</tbody>
		</table>
	);
}

/** The amount a payment's words name (the first figure with its asset), for the ledger column. */
const amountOf = (p: ProposalStatus) => /(\d+(?:\.\d+)? (?:XLM|USDC))/.exec(p.words ?? "")?.[1] ?? "";

function Activity(c: Ctx) {
	if (!c.snap) return <Loading />;
	return (
		<section className="card">
			<Ledger c={c} />
			<p className="muted">Every row is a receipt: open it to see who approved, who signed and the transaction on Stellar.</p>
		</section>
	);
}

function Receive(c: Ctx) {
	const [copied, setCopied] = useState(false);
	if (!c.snap) return <Loading />;
	const address = c.snap.address;
	return (
		<div className="grid wide-narrow">
			<div className="card">
				<h2>This wallet's private address</h2>
				<p className="muted">Give it to another Conclave wallet. A payment to it hides the amount and the sender from everyone else.</p>
				<p className="check-code">
					Check code <b id="check-code">{checkCode(address)}</b>
					<span className="muted"> Whoever pays you sees the same code when they paste this address: read it to each other.</span>
				</p>
				<div className="link-box" id="receive-address">
					{short(address)}
				</div>
				<details>
					<summary>Show the whole address ({address.length.toLocaleString()} characters: it carries a post-quantum key)</summary>
					<div className="link-box">{address}</div>
				</details>
				<div className="actions">
					<button
						type="button"
						className="secondary"
						onClick={() => {
							void navigator.clipboard?.writeText(address);
							setCopied(true);
						}}
					>
						{copied ? "Copied" : "Copy address"}
					</button>
				</div>
			</div>
			<AskForPayment address={address} asset={c.asset} />
			<div className="card flat">
				<h2>Adding money from outside</h2>
				<p className="muted">On testnet, "Add money" in a new payment brings test {c.asset} from the relayer's faucet funds into the pool. The amount is public as it enters; from then on it is hidden.</p>
			</div>
		</div>
	);
}

/** A payment request link and QR code for this wallet's private address. */
function AskForPayment({ address, asset }: { address: string; asset: AssetCode }) {
	const [amount, setAmount] = useState("");
	const [note, setNote] = useState("");
	const [link, setLink] = useState("");
	const [error, setError] = useState("");
	const [copied, setCopied] = useState(false);
	const make = () => {
		try {
			setError("");
			setCopied(false);
			setLink(formatPayRequest(`${location.origin}${location.pathname}`, { to: address, amount: amount.trim() ? parseAmount(amount) : undefined, note: note.trim() || undefined }));
		} catch (e) {
			setLink("");
			setError((e as Error).message);
		}
	};
	return (
		<div className="card" id="ask-for-payment">
			<h2>Ask for a payment</h2>
			<p className="muted">Another Conclave team opens the link or scans the code; their wallet starts a payment to you with these details, and they approve it as usual.</p>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					make();
				}}
			>
				<label htmlFor="request-amount">Amount in {asset} (optional)</label>
				<input id="request-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Let them choose" />
				<label htmlFor="request-note">Note (optional, they see it)</label>
				<input id="request-note" maxLength={MAX_MEMO} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What it is for" />
				<div className="actions">
					<button type="submit" className="secondary" id="make-request">
						Make the link
					</button>
				</div>
			</form>
			{error ? (
				<p className="notice error" role="alert">
					{error}
				</p>
			) : null}
			{link ? (
				<>
					<Qr text={link} label="QR code of this payment request" />
					<div className="link-box" id="request-link">
						{link}
					</div>
					<div className="actions">
						<button
							type="button"
							className="secondary"
							onClick={() => {
								void navigator.clipboard?.writeText(link);
								setCopied(true);
							}}
						>
							{copied ? "Copied" : "Copy link"}
						</button>
					</div>
				</>
			) : null}
		</div>
	);
}

function Members(c: Ctx & { session: SetupSession; invite?: string }) {
	const st = c.session.state;
	const [linkFor, setLinkFor] = useState<number>();
	const repairs = c.snap?.repairs ?? [];
	const approveAs = (seat: number) => (seat === c.mySeat ? c.runners?.me : c.runners?.others.find((o) => o.seat === seat)?.runner);
	const myHelpSeats = c.alone ? seats(c.total) : [c.mySeat];
	return (
		<>
		{repairs.filter((r) => !r.done).length ? (
			<section className="card" id="repair-requests">
				<h2>Someone asked to repair a lost device</h2>
				<p className="muted">
					Approve only after you spoke to that person (call them, or meet) and the code they read you is exactly the one below. Approving an impostor gives
					them that member's share of the key.
				</p>
				<ul className="list">
					{repairs
						.filter((r) => !r.done)
						.map((r) => (
							<li key={r.rid} data-repair={r.seat}>
								<div className="grow">
									<b>
										{c.nameOf(r.seat)} (seat {r.seat})
									</b>{" "}
									<span className="muted">asks for their share on a new device</span>
									<code className="mono repair-code">{r.code}</code>
									<span className="muted">
										{r.helpers
											? `Approved. Helpers: ${r.helpers.map(c.nameOf).join(", ")}; ${r.waitingFor?.length ? `waiting for ${r.waitingFor.map(c.nameOf).join(", ")} to open the wallet` : "rebuilding…"}`
											: `${r.approvers.length} of ${c.threshold} approvals`}
									</span>
									{r.conflict ? (
										<span className="notice error">
											Two requests for this seat are open, so neither can be approved. Ask {c.nameOf(r.seat)} which code is theirs, and mark the other one "not theirs".
										</span>
									) : null}
									{r.trouble ? <span className="notice error">This device could not do its part: {r.trouble}</span> : null}
								</div>
								{!r.helpers && !r.conflict
									? myHelpSeats
											.filter((s) => s !== r.seat && !r.approvers.includes(s))
											.map((s) => (
												<button
													type="button"
													key={s}
													className="secondary"
													data-approve-repair={s}
													disabled={c.acting || !c.canAct}
													onClick={() => void c.act(async () => approveAs(s)!.approveRepair(r.seat, r.rid), "Approved. Your device helps rebuild the share while this wallet is open.")}
												>
													{c.alone ? `Codes match: approve as ${c.nameOf(s)}` : "The codes match: approve"}
												</button>
											))
									: null}
								{!r.helpers
									? myHelpSeats
											.filter((s) => s !== r.seat && !r.rejecters.includes(s) && !r.approvers.includes(s))
											.map((s) => (
												<button
													type="button"
													key={`no-${s}`}
													className="secondary"
													data-reject-repair={s}
													disabled={c.acting || !c.canAct}
													onClick={() => void c.act(async () => approveAs(s)!.rejectRepair(r.seat, r.rid), "Marked as not theirs.")}
												>
													{c.alone ? `Not theirs (as ${c.nameOf(s)})` : "Codes differ, or not theirs"}
												</button>
											))
									: null}
							</li>
						))}
				</ul>
			</section>
		) : null}
		<div className="grid wide-narrow">
			<section className="card">
				<h2>
					{c.total} members · any {c.threshold} can spend
				</h2>
				<div className="seals">
					{seats(c.total).map((seat) => (
						<div className="seal-slot" key={seat}>
							<Seal letter={c.nameOf(seat)} state="pressed" />
							<b>{c.nameOf(seat)}</b>
							{!c.alone && seat === c.mySeat ? <span>you</span> : <span>seat {seat}</span>}
						</div>
					))}
				</div>
				<p className="muted">
					Each member's device holds one share of the spending key. No one, including us, holds the whole key. The wallet keeps working if{" "}
					{c.total - c.threshold} device{c.total - c.threshold === 1 ? " is" : "s are"} lost.
				</p>
				<p className="hint">The members and the rule are part of the key. To change them, make a new wallet with the new members and move the money to it with approved private payments{c.alone ? "." : ": the steps are below."}</p>
				{c.invite && c.threshold > c.total - 1 ? (
					<p className="hint">
						Every member must approve here, so a lost device cannot be repaired by the others: keep a backup file of each share (Security & recovery).
					</p>
				) : null}
				{c.invite && c.threshold <= c.total - 1 ? (
					<>
						<h3>A teammate lost their device?</h3>
						<p className="muted">
							Make a repair link for them and send it privately. On their new device it shows a code; you and {c.threshold - 1 > 0 ? `${c.threshold - 1} more member${c.threshold > 2 ? "s" : ""}` : "nobody else"} compare it with them and approve. Their share is rebuilt exactly; the wallet, its address and everyone else's shares stay the same.
						</p>
						<div className="actions">
							{seats(c.total)
								.filter((s) => s !== c.mySeat)
								.map((s) => (
									<button type="button" className="secondary" key={s} data-repair-link={s} onClick={() => setLinkFor(s)}>
										Repair link for {c.nameOf(s)}
									</button>
								))}
						</div>
						{linkFor ? (
							<div className="link-box" id="repair-link">
								{`${c.invite.replace("#join=", "#repair=")}.${linkFor}`}
							</div>
						) : null}
					</>
				) : null}
			</section>
			<section className="card">
				<h2>This device</h2>
				<dl className="facts">
					<dt>You are</dt>
					<dd>
						{c.alone ? "every member (demo)" : `${c.myName}, seat ${c.mySeat}`}
					</dd>
					<dt>Signs here</dt>
					<dd>{c.canAct || c.acting ? "Yes, in this tab" : "Not in this tab (another tab holds the wallet)"}</dd>
					<dt>Key share</dt>
					<dd>
						Kept in this browser{device() ? ` (device "${device()}")` : ""},{" "}
						{hasVault() ? "sealed by the device lock." : <>not sealed: <a href="#security">lock this device</a>.</>}
					</dd>
					<dt>Wallet id</dt>
					<dd className="mono">{st.walletId}</dd>
				</dl>
				{c.alone ? <ForgetDemo walletId={st.walletId} /> : null}
			</section>
		</div>
		</>
	);
}

/** Takes a demo wallet off this device, after one confirming step (a demo's test money is left in the pool). */
function ForgetDemo({ walletId }: { walletId: string }) {
	const [asking, setAsking] = useState(false);
	const [problem, setProblem] = useState("");
	if (!asking) {
		return (
			<button type="button" className="danger" id="forget-demo" onClick={() => setAsking(true)}>
				Remove this demo wallet
			</button>
		);
	}
	return (
		<fieldset className="confirm">
			<legend className="sr-only">Remove this demo wallet?</legend>
			<p>Remove it from this browser? Its test money stays in the pool, out of reach. This cannot be undone.</p>
			<div className="actions">
				<button
					type="button"
					className="danger"
					onClick={() => {
						try {
							forgetDemoWallet(walletId);
							location.hash = "";
						} catch (e) {
							console.error("removing the demo wallet failed", { walletId, error: e });
							setProblem((e as Error).message);
						}
					}}
				>
					Yes, remove it
				</button>
				<button type="button" className="secondary" onClick={() => setAsking(false)}>
					Keep it
				</button>
			</div>
			{problem ? (
				<p className="notice error" role="alert">
					{problem}
				</p>
			) : null}
		</fieldset>
	);
}

const KINDS: { kind: Intent["kind"]; label: string }[] = [
	{ kind: "deposit", label: "Add money" },
	{ kind: "pay", label: "Pay privately" },
	{ kind: "withdraw", label: "Cash out" },
];

function Propose(c: Ctx) {
	// A payment request opened on this device (#pay=…) fills the form once.
	const [asked] = useState(peekRequest);
	useEffect(() => dropRequest(), []);
	// Otherwise, what was being written here last time (a draft).
	const [draft] = useState(() => (asked ? undefined : loadDraft(c.walletId)));
	const [kind, setKind] = useState<Intent["kind"]>(asked ? "pay" : (draft?.kind ?? (c.alone ? "deposit" : "pay")));
	const [amount, setAmount] = useState(asked?.amount ? xlm(asked.amount, c.asset).replace(` ${c.asset}`, "") : (draft?.amount ?? ""));
	const [to, setTo] = useState(asked?.to ?? draft?.to ?? "");
	const [memo, setMemo] = useState(asked?.note ?? draft?.memo ?? "");
	useEffect(() => {
		const t = setTimeout(() => saveDraft(c.walletId, { kind, to, amount, memo }), 400);
		return () => clearTimeout(t);
	}, [c.walletId, kind, to, amount, memo]);
	const [expiry, setExpiry] = useState<ExpiryChoice>(DEFAULT_EXPIRY);
	if (!c.snap) return <Loading />;
	const open = c.snap.proposals.find(isOpen);
	if (open) {
		return (
			<div className="card">
				<h2>One payment at a time</h2>
				<p className="muted">A payment is still in session. Wait until it is sent or expires, or call it off.</p>
				<div className="actions">
					<a className="button secondary" href={walletHref(c.walletId, "payment", open.id)}>
						Open it
					</a>
				</div>
			</div>
		);
	}
	const runner = c.runners?.me;
	const propose = async () => {
		let id = "";
		const ok = await c.act(async () => {
			const value = parseAmount(amount);
			const intent: Intent =
				kind === "deposit" ? { kind: "deposit", amount: value } : kind === "pay" ? { kind: "pay", amount: value, to: parseReceiveAddress(to) } : { kind: "withdraw", amount: value, to: to.trim() };
			id = await runner!.propose(intent, { memo: memo.trim() || undefined, expiry });
			dropDraft(c.walletId);
		}, "Proposed. Your teammates see it now.");
		// After the refresh, so the payment page has it.
		if (ok && id) location.hash = walletHref(c.walletId, "payment", id);
	};
	return (
		<div className="grid wide-narrow">
			<div className="card">
				<fieldset className="segmented">
					<legend className="sr-only">Kind of payment</legend>
					{KINDS.map((k) => (
						<button type="button" key={k.kind} id={`kind-${k.kind}`} aria-pressed={kind === k.kind} onClick={() => setKind(k.kind)}>
							{k.label}
						</button>
					))}
				</fieldset>
				<label htmlFor="amount">Amount ({c.asset})</label>
				<input id="amount" inputMode="decimal" placeholder="e.g. 10" value={amount} onChange={(e) => setAmount(e.target.value)} />
				{kind !== "deposit" ? (
					<>
						<label htmlFor="to">{kind === "pay" ? "To (their Conclave receive address)" : "To (Stellar account, G…)"}</label>
						<input id="to" autoComplete="off" placeholder={kind === "pay" ? "conclave2.…" : "G…"} value={to} onChange={(e) => setTo(e.target.value)} />
						{kind === "pay" && to.trim().startsWith("conclave") ? (
							<p className="hint check-code" id="to-check-code">
								Check code <b>{checkCode(to)}</b>: ask the person you are paying to read theirs from their Receive page. If the codes differ, do not
								send.
							</p>
						) : null}
						{c.contacts.some((x) => x.kind === kind) ? (
							<>
								<label htmlFor="pick-contact" className="sr-only">
									Or pick from the address book
								</label>
								<select id="pick-contact" value={c.contacts.find((x) => x.address === to.trim())?.address ?? ""} onChange={(e) => setTo(e.target.value)}>
									<option value="">Or pick from your address book…</option>
									{c.contacts
										.filter((x) => x.kind === kind)
										.map((x) => (
											<option key={x.address} value={x.address}>
												{x.name}
											</option>
										))}
								</select>
							</>
						) : (
							<p className="hint">
								Paying the same address often? <a href="#contacts">Save it in the address book.</a>
							</p>
						)}
					</>
				) : null}
				<label htmlFor="memo">
					Note for the members <span className="muted">(optional, never on chain)</span>
				</label>
				<input id="memo" maxLength={MAX_MEMO} placeholder="e.g. December rent" value={memo} onChange={(e) => setMemo(e.target.value)} />
				<label htmlFor="expiry">Open for approvals</label>
				<select id="expiry" value={expiry} onChange={(e) => setExpiry(e.target.value as ExpiryChoice)}>
					<option value="1h">1 hour</option>
					<option value="6h">6 hours</option>
					<option value="24h">24 hours</option>
				</select>
				<p className={kind === "withdraw" ? "hint public" : "hint"}>
					{kind === "deposit"
						? `Test ${c.asset} from the faucet goes into the private pool. The amount is public as it enters; from then on it is hidden.`
						: kind === "pay"
							? "Amount and recipient stay hidden from everyone outside the two teams."
							: `Cashing out is public: the amount and the receiving account show on Stellar. Who approved stays private.${c.asset === "USDC" ? " The receiving account needs a USDC trustline, or the pool refuses the payment." : ""}`}
				</p>
				<div className="actions">
					<button type="button" id="propose" disabled={c.acting || !c.canAct} onClick={() => void propose()}>
						Propose
					</button>
					<span className="muted">Nothing moves until {c.threshold} members approve, each on their own device.</span>
				</div>
			</div>
			<div className="card flat">
				<h2>What happens next</h2>
				<p className="muted">Every member's device rebuilds this payment from its own copy of the wallet and shows it in plain words. When {c.threshold} seals are pressed, the chosen devices sign, the proposer's device makes the proof (about a minute), and the relayer submits it.</p>
			</div>
		</div>
	);
}

const trackFor = (kind: ProposalStatus["kind"]) => ["Proposed", "Approved", "Signed", kind === "withdraw" ? "Cashed out" : kind === "deposit" ? "Added" : "Sent privately"];

function stageOf(p: ProposalStatus, proving: boolean): number {
	if (p.sent) return 4;
	if (proving) return 3;
	if (p.signingSet?.every((x) => p.shares.includes(x))) return 3;
	if (p.signingSet) return 2;
	return 1;
}

function PaymentPage(c: Ctx & { id: string }) {
	if (!c.snap) return <Loading />;
	const p = c.snap.proposals.find((x) => x.id === c.id);
	if (!p) {
		return (
			<div className="card">
				<p className="muted">Reading this payment from the relay… If it does not appear, it has not reached this device.</p>
				<div className="working" />
			</div>
		);
	}
	const at = p.proposedAt ?? 0;
	return (
		<>
			{p.sent ? (
				<Sent title="Payment sent">
					<p>The team's decision is on Stellar.</p>
				</Sent>
			) : null}
			<ProposalCard c={c} p={p} detail />
			<section className="card">
				<h2>Receipt</h2>
				<dl className="facts">
					<dt>Proposed by</dt>
					<dd>{c.alone || p.by !== c.mySeat ? c.nameOf(p.by) : "you"}{at ? `, ${ago(c.snap.ledger, at)}` : ""}</dd>
					<dt>Approved by</dt>
					<dd>{p.approvals.length ? p.approvals.map(c.nameOf).join(", ") : "nobody yet"}</dd>
					<dt>Signed by</dt>
					<dd>{p.signingSet ? p.signingSet.filter((x) => p.shares.includes(x) || p.sent).map(c.nameOf).join(", ") || "nobody yet" : "not chosen yet"}</dd>
					{p.cancelBy?.length ? (
						<>
							<dt>{p.cancelled ? "Called off by" : "Asked to call it off"}</dt>
							<dd>
								{p.cancelBy.map(c.nameOf).join(", ")}
								{p.cancelled ? "" : ` (${p.cancelBy.length} of ${p.threshold} needed, or the proposer)`}
							</dd>
						</>
					) : null}
					{isOpen(p) ? (
						<>
							<dt>Time to approve</dt>
							<dd id="time-left">{timeLeft(c.snap.ledger, p.expiry)}</dd>
						</>
					) : null}
					<dt>On Stellar</dt>
					<dd>
						{p.sent?.length === 64 ? (
							<a href={`${EXPLORER}${p.sent}`} target="_blank" rel="noopener noreferrer" className="mono">
								{p.sent}
							</a>
						) : p.sent ? (
							p.sent
						) : (
							"not sent"
						)}
					</dd>
				</dl>
				<details className="tech">
					<summary>Technical details</summary>
					<dl className="facts">
						<dt>Payment id</dt>
						<dd className="mono">{p.id}</dd>
						{at ? (
							<>
								<dt>Proposed at</dt>
								<dd>ledger {at}</dd>
							</>
						) : null}
						<dt>Open until</dt>
						<dd>{p.expiry ? `ledger ${p.expiry}, about ${hoursOpen(p)} after it was proposed` : "unknown"}</dd>
					</dl>
				</details>
			</section>
			<section className="card" id="two-views">
				<h2>Who sees what</h2>
				<div className="two-views">
					<div>
						<h3>Your team sees</h3>
						<ul>
							<li>{p.words ?? "The payment, in words"}</li>
							{p.memo ? <li>The note: {p.memo}</li> : null}
							<li>Approved by {p.approvals.length ? p.approvals.map(c.nameOf).join(", ") : "nobody yet"}</li>
						</ul>
					</div>
					<div>
						<h3>Stellar shows everyone</h3>
						<ul>
							{outsidersSee(p.kind).map((x) => (
								<li key={x}>{x}</li>
							))}
						</ul>
						<p className="muted">Not who approved{p.kind === "pay" ? ", not the amount, and not who was paid" : ""}.</p>
					</div>
				</div>
			</section>
			<ChatPanel room={c.chat} thread={c.id} nameOf={c.nameOf} mySeat={c.mySeat} title="Talk about this payment" />
		</>
	);
}

function ProposalCard({ c, p, detail }: { c: Ctx; p: ProposalStatus; detail?: boolean }) {
	// The runner makes the proof only once every chosen signer's share is in.
	const proving = !p.sent && !p.refused && /proof|Sending/i.test(p.note ?? "");
	const stage = stageOf(p, proving);
	const open = isOpen(p);
	const st = statusOf(p);
	const badge = p.sent ? (
		<span className="badge ok">Sent</span>
	) : p.cancelled ? (
		<span className="badge off">Called off</span>
	) : p.expired ? (
		<span className="badge off">Expired</span>
	) : p.refused ? (
		<span className="badge bad">Refused</span>
	) : proving ? (
		<span className="badge wait">Making the proof</span>
	) : (
		<span className="badge wait">{st.word} seals</span>
	);
	// Notes come from the runner with seat numbers; show names instead.
	const note = p.note?.replace(/\bseats? (\d+(?:, \d+)*)/gi, (_, list: string) => list.split(", ").map((n) => c.nameOf(Number(n))).join(", "));
	const others = c.runners?.others ?? [];
	// Enough approvals: more are only needed when a chosen signer went quiet.
	const approveAs = others
		.filter(() => p.approvals.length < p.threshold || /did not sign in time/i.test(p.note ?? ""))
		.filter((o) => !p.approvals.includes(o.seat) && !o.runner.signer.nonces[p.id]);
	const me = c.runners?.me;
	// Play alone: call it off as the proposer, whichever member that is here.
	const canceller = p.by === c.mySeat ? me : others.find((o) => o.seat === p.by)?.runner ?? me;
	const iAskedOff = p.cancelBy?.includes(c.mySeat);
	// the payment in bold; what follows it (such as what stays in the wallet) under it, smaller
	const [first, rest] = splitWords(p.words);
	return (
		<article className="card proposal" data-proposal={p.id}>
			<div className="top-line">
				<span className="eyebrow">{open ? "Waiting for approval" : "Decided"}</span>
				{badge}
			</div>
			<p className="words">
				{detail || !open ? first || "A payment this device could not read" : <a href={walletHref(c.walletId, "payment", p.id)}>{first || "A payment this device could not read"}</a>}
			</p>
			{rest ? <p className="words-rest">{rest}</p> : null}
			{p.memo ? <p className="memo">{p.memo}</p> : null}
			{nameFor(c.contacts, p.to) ? (
				<p className="muted" data-contact-name>
					To <b>{nameFor(c.contacts, p.to)}</b>, from the address book.
				</p>
			) : null}
			{p.kind === "pay" && p.to ? (
				<p className="muted" data-check-code>
					To the address with check code <b>{checkCode(p.to)}</b>
				</p>
			) : null}
			<p className="muted">Proposed by {c.alone || p.by !== c.mySeat ? c.nameOf(p.by) : "you"}</p>
			{p.refused && !p.expired ? <div className="notice error">This device refuses it: {p.refused}</div> : null}
			{!p.refused && !p.cancelled ? (
				<ol className="track" aria-label="Progress">
					{trackFor(p.kind).map((label, k) => (
						<li key={label} className={k < stage ? "done" : k === stage ? "now" : undefined}>
							{label}
						</li>
					))}
				</ol>
			) : null}
			<div className="seals">
				{seats(c.total).map((seat) => {
					const signed = p.shares.includes(seat) || (Boolean(p.sent || proving) && Boolean(p.signingSet?.includes(seat)));
					const chosen = p.signingSet?.includes(seat);
					const approved = p.approvals.includes(seat);
					const state: SealState = signed ? "signed" : chosen && open ? "waiting" : approved ? "pressed" : "blank";
					const what = signed ? "signed" : chosen && open ? "to sign" : approved ? "approved" : open ? "waiting" : "did not approve";
					return (
						<div className="seal-slot" key={seat} data-seal={seat} data-state={state}>
							<Seal letter={c.nameOf(seat)} state={state} label={`${c.nameOf(seat)}: ${what}`} />
							<b>{c.nameOf(seat)}</b>
							<span>{what}</span>
						</div>
					);
				})}
			</div>
			{proving || (p.signingSet && !p.sent && open && p.signingSet.every((x) => p.shares.includes(x))) ? <ProofProgress note={p.note} sent={Boolean(p.sent)} /> : null}
			{note && !p.sent ? <p className="note">{note}</p> : null}
			{p.cancelled ? <p className="note">Called off: no device signs or sends it.</p> : null}
			{!p.cancelled && p.cancelBy?.length ? (
				<p className="note">
					{p.cancelBy.map(c.nameOf).join(", ")} asked to call it off. It is off when its proposer asks, or {c.threshold} members do.
				</p>
			) : null}
			{p.expired ? <p className="note">It was not approved within {hoursOpen(p)}, so the pool would refuse it now.</p> : null}
			{c.canAct ? (
				<div className="actions">
					{open && !p.iApproved ? (
						<button type="button" data-approve={p.id} data-seat={c.mySeat} onClick={() => void c.act(() => me!.approve(p.id), c.alone ? `${c.myName} approved.` : "Your seal is pressed. Waiting for the others.")}>
							{c.alone ? `Approve as ${c.myName}` : "Press my seal"}
						</button>
					) : null}
					{open
						? approveAs.map((o) => (
								<button type="button" key={o.seat} className="secondary" data-approve-as={o.seat} data-proposal-id={p.id} onClick={() => void c.act(() => o.runner.approve(p.id), `${o.name} approved.`)}>
									Approve as {o.name}
								</button>
							))
						: null}
					{open && detail && !iAskedOff && !p.signingSet?.every((x) => p.shares.includes(x)) ? (
						<button type="button" className="danger" data-cancel={p.id} onClick={() => void c.act(() => (c.alone ? canceller! : me!).cancel(p.id), p.by === c.mySeat || c.alone ? "Called off." : "You asked to call it off.")}>
							{p.by === c.mySeat || c.alone ? "Call it off" : "Ask to call it off"}
						</button>
					) : null}
					{!open && !p.sent && (p.cancelled || p.expired) && detail && !c.snap?.open ? (
						<button type="button" className="secondary" data-propose-again={p.id} onClick={async () => {
								let id = "";
								if (await c.act(async () => { id = await me!.proposeAgain(p.id); }, "Proposed again.")) location.hash = walletHref(c.walletId, "payment", id);
							}}>
							Propose again
						</button>
					) : null}
				</div>
			) : null}
			{!c.alone && open && p.iApproved ? <p className="note">Your seal is pressed.</p> : null}
		</article>
	);
}

/** The steps after the seals are in, with the time so far: a proof takes 20 to 40 seconds. */
function ProofProgress({ note, sent }: { note?: string; sent: boolean }) {
	const [start] = useState(() => Date.now());
	const [now, setNow] = useState(start);
	useEffect(() => {
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, []);
	const step = proofStep(note, sent);
	return (
		<div className="proof-progress" role="status" aria-live="polite">
			<ol>
				{PROOF_STEPS.map((label, k) => (
					<li key={label} className={k < step ? "done" : k === step ? "now" : undefined}>
						{label}
					</li>
				))}
			</ol>
			<p className="muted">
				{Math.round((now - start) / 1000)} s so far · usually 20 to 40 s. Keep this tab open.
			</p>
		</div>
	);
}

/** The team's shared address book: optional; every member sees and can change it. */
function TeamBook({ c, session, shared, onChange }: { c: Ctx; session: SetupSession; shared: SharedContact[]; onChange: () => Promise<unknown> }) {
	const [name, setName] = useState("");
	const [address, setAddress] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const run = async (f: () => Promise<void>) => {
		setBusy(true);
		setError("");
		try {
			await f();
			await onChange();
		} catch (e) {
			console.error("team address book change failed", e);
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	};
	const own = c.contacts.filter((x) => !shared.some((s) => s.address === x.address));
	return (
		<section className="card" id="team-book">
			<h2>The team's address book</h2>
			<p className="muted">
				Optional. Entries here are sealed for the wallet, so every member sees them when proposing a payment. Your own address book stays on this device.
			</p>
			{shared.length ? (
				<ul className="list">
					{shared.map((x) => (
						<li key={x.address}>
							<b>{x.name}</b> <span className="mono muted">{x.address.length > 24 ? `${x.address.slice(0, 18)}…` : x.address}</span>
							<span className="muted"> · added by {c.nameOf(x.by)}</span>{" "}
							<button type="button" className="secondary" disabled={busy || c.alone} onClick={() => void run(() => removeShared(session, x.address))}>
								Remove
							</button>
						</li>
					))}
				</ul>
			) : (
				<p className="muted">Nothing shared yet.</p>
			)}
			{error ? (
				<p className="notice error" role="alert">
					{error}
				</p>
			) : null}
			{c.alone ? null : (
				<form
					onSubmit={(e) => {
						e.preventDefault();
						void run(async () => {
							await shareContact(session, { name, address });
							setName("");
							setAddress("");
						});
					}}
				>
					{own.length ? (
						<>
							<label htmlFor="share-own">Share one from your address book</label>
							<select
								id="share-own"
								value=""
								onChange={(e) => {
									const x = own.find((o) => o.address === e.target.value);
									if (x) {
										setName(x.name);
										setAddress(x.address);
									}
								}}
							>
								<option value="">Choose…</option>
								{own.map((o) => (
									<option key={o.address} value={o.address}>
										{o.name}
									</option>
								))}
							</select>
						</>
					) : null}
					<label htmlFor="share-name">Name</label>
					<input id="share-name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
					<label htmlFor="share-address">Address (a Conclave receive address or a Stellar G… account)</label>
					<input id="share-address" className="mono" value={address} onChange={(e) => setAddress(e.target.value)} />
					<div className="actions">
						<button type="submit" disabled={busy || !name.trim() || !address.trim() || shared.length >= MAX_SHARED}>
							Share with the team
						</button>
					</div>
				</form>
			)}
		</section>
	);
}

const shortTo = (to: string) => (to.length > 24 ? `${to.slice(0, 18)}…` : to);

/** Batches still running or waiting for approval, with this member's part in them. */
function Batches(c: Ctx) {
	const live = (c.snap?.batches ?? []).filter((b) => !b.done && !b.cancelled && !b.expired);
	if (!live.length) return null;
	const runner = c.runners?.me;
	return (
		<>
			{live.map((b) => {
				const approved = b.approvers.length >= b.threshold;
				return (
					<section className="card batch" key={b.id} id={`batch-${b.id}`}>
						<h2>
							A batch of {b.items.length} payments, from {c.alone || b.by !== c.mySeat ? c.nameOf(b.by) : "you"}
						</h2>
						<ol className="batch-items">
							{b.items.map((i, k) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: a plan's items never change or move; the position is the step.
								<li key={`${b.id}-${k}`} className={k < b.stepsSent ? "sent" : undefined}>
									{i.kind === "pay" ? "Pay" : "Cash out"} <b>{xlm(BigInt(i.amount), c.asset)}</b> to {nameFor(c.contacts, i.to) ? <b>{nameFor(c.contacts, i.to)}</b> : null}{" "}
									<span className="mono muted">{shortTo(i.to)}</span>
									{i.memo ? <span className="muted"> · {i.memo}</span> : null}
									{k < b.stepsSent ? <span className="muted"> · sent</span> : null}
								</li>
							))}
						</ol>
						<p className="muted">
							{approved
								? `Approved. ${b.stepsSent} of ${b.items.length} sent; each step is checked and signed as its own payment.`
								: `${b.approvers.length} of ${b.threshold} approvals. Approving lets this device approve each step that matches this list, and nothing else.`}
						</p>
						{b.note ? <p className={b.held ? "notice" : "notice error"}>{b.note}</p> : null}
						<div className="actions">
							{!b.iApproved && !c.alone ? (
								<button type="button" disabled={!c.canAct || !runner} onClick={() => void c.act(() => runner!.approveBatch(b.id), "You approved the batch.")}>
									Approve the batch
								</button>
							) : null}
							<button type="button" className="secondary" disabled={!c.canAct || !runner} onClick={() => void c.act(() => runner!.cancelBatch(b.id), "You asked to call the batch off.")}>
								Call it off
							</button>
						</div>
					</section>
				);
			})}
		</>
	);
}

interface Row {
	id: number;
	to: string;
	amount: string;
	memo: string;
}

let rowIds = 0;
const newRow = (): Row => ({ id: rowIds++, to: "", amount: "", memo: "" });

/** Several payments approved at once (2 to 5), sent one after another. */
function PlanBatch(c: Ctx) {
	const [rows, setRows] = useState<Row[]>([
		newRow(),
		newRow(),
	]);
	const runner = c.runners?.me;
	const set = (k: number, change: Partial<Row>) => setRows((r) => r.map((x, i) => (i === k ? { ...x, ...change } : x)));
	const plan = () =>
		c.act(async () => {
			const items = rows.map((r) => {
				const to = r.to.trim();
				const kind = to.startsWith("G") ? ("withdraw" as const) : ("pay" as const);
				return { kind, to: kind === "pay" ? formatReceiveAddress(parseReceiveAddress(to)) : to, amount: parseAmount(r.amount).toString(), ...(r.memo.trim() ? { memo: r.memo.trim() } : {}) };
			});
			await runner!.planBatch(items);
			setRows([
				newRow(),
				newRow(),
			]);
		}, "Batch planned. When enough members approve it, each payment goes out in turn.");
	if (c.alone) return null;
	return (
		<section className="card" id="plan-batch">
			<h2>Several payments at once</h2>
			<p className="muted">
				Up to {MAX_BATCH}. The team approves the list once; then each payment is proposed, checked and signed on its own, one after another.
			</p>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void plan();
				}}
			>
				{rows.map((r, k) => (
					<fieldset key={r.id} className="batch-row">
						<legend>Payment {k + 1}</legend>
						<label htmlFor={`batch-to-${k}`}>To (a Conclave receive address, or a Stellar G… account to cash out)</label>
						<input id={`batch-to-${k}`} className="mono" list="batch-contacts" value={r.to} onChange={(e) => set(k, { to: e.target.value })} />
						<label htmlFor={`batch-amount-${k}`}>Amount ({c.asset})</label>
						<input id={`batch-amount-${k}`} inputMode="decimal" value={r.amount} onChange={(e) => set(k, { amount: e.target.value })} />
						<label htmlFor={`batch-memo-${k}`}>Note for the members (optional)</label>
						<input id={`batch-memo-${k}`} maxLength={280} value={r.memo} onChange={(e) => set(k, { memo: e.target.value })} />
					</fieldset>
				))}
				<datalist id="batch-contacts">
					{c.contacts.map((x) => (
						<option key={x.address} value={x.address}>
							{x.name}
						</option>
					))}
				</datalist>
				<div className="actions">
					<button type="button" className="secondary" disabled={rows.length >= MAX_BATCH} onClick={() => setRows((r) => [...r, newRow()])}>
						Add a payment
					</button>
					<button type="button" className="secondary" disabled={rows.length <= 2} onClick={() => setRows((r) => r.slice(0, -1))}>
						Remove the last
					</button>
					<button type="submit" disabled={!c.canAct || !runner || rows.some((r) => !r.to.trim() || !r.amount.trim())}>
						Plan the batch
					</button>
				</div>
			</form>
		</section>
	);
}

/** How long a payment was open for approvals, in words. */
function hoursOpen(p: ProposalStatus): string {
	if (!p.expiry || p.proposedAt === undefined) return "its time";
	const h = Math.round(((p.expiry - p.proposedAt) * 5) / 3600);
	return h === 1 ? "1 hour" : `${h} hours`;
}

/** Changing who is in the wallet: a new wallet with the new members, then move the money there. */
function ChangeMembers(c: Ctx) {
	const [to, setTo] = useState("");
	const [left, setLeft] = useState<number>();
	const runner = c.runners?.me;
	if (c.alone) return null;
	const move = async () => {
		let target: string | undefined;
		const ok = await c.act(async () => {
			const r = await runner!.planMove(to.trim());
			setLeft(r.left);
			target = r.kind === "payment" ? walletHref(c.walletId, "payment", r.id) : walletHref(c.walletId, "overview");
		}, "Move proposed. It needs the usual approvals.");
		if (ok && target) location.hash = target;
	};
	return (
		<section className="card" id="change-members">
			<h2>Change who is in this wallet</h2>
			<p className="muted">
				A wallet's members and threshold are fixed when it is made: each member's key share comes from that setup. To add or remove someone, or change how many must approve:
			</p>
			<ol>
				<li>
					<a href="#new">Start a new wallet</a> with the new members, and wait until it is ready.
				</li>
				<li>Paste its receive address (Receive page of the new wallet) below, and propose moving everything there.</li>
				<li>Once the move is sent, the old wallet is empty. Members who leave keep nothing that can spend the new one.</li>
			</ol>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void move();
				}}
			>
				<label htmlFor="move-to">The new wallet's receive address</label>
				<input id="move-to" className="mono" placeholder="conclave2…" value={to} onChange={(e) => setTo(e.target.value)} />
				<div className="actions">
					<button type="submit" disabled={!c.canAct || !runner || !to.trim()}>
						Propose moving everything
					</button>
				</div>
			</form>
			{left ? <p className="notice">{left} more notes remain after this move; propose another move once it is sent.</p> : null}
		</section>
	);
}

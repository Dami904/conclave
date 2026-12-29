"use client";
// A wallet on this device: setup until it is ready, then the wallet itself.
import { hexToBytes } from "@noble/hashes/utils.js";
import { useEffect, useMemo, useState } from "react";
import type { SignerState } from "../../src/core/approval";
import { formatInvite } from "../../src/core/invite";
import { RelayClient } from "../../src/core/relayClient";
import { deriveWalletKeys } from "../../src/core/seal";
import type { SetupState, SetupStatus } from "../../src/core/setup";
import { SetupSession } from "../../src/core/setupSession";
import type { WalletPage } from "../lib/route";
import { load, relayUrl, updateWallet } from "../lib/wallets";
import { PageHead, Stepper } from "./Pages";
import { Wallet, type WalletProps } from "./Wallet";
import { oneAtATime } from "../lib/oneAtATime";

const POLL_MS = 2000;

export function WalletScreen({ walletId, sub, arg }: { walletId: string; sub: WalletPage; arg?: string }) {
	const saved = useMemo(() => load(walletId), [walletId]);
	if (!saved) {
		return (
			<>
				<PageHead title="Not on this device" />
				<div className="card">
					<p>This wallet's key share is not in this browser. Each device keeps its own share, and nothing is stored on our server, so a wallet opens only where its share is.</p>
					<ul className="ways-back">
						<li>
							<b>On another device?</b> Open the wallet there.
						</li>
						<li>
							<b>Joining?</b> Open the invite link you were sent, in this browser.
						</li>
						<li>
							<b>Have a backup file?</b> Restore it on the <a href="#security">Security &amp; recovery</a> page.
						</li>
						<li>
							<b>Lost the device?</b> Ask a teammate for a repair link: enough members approve, and your share is rebuilt here.
						</li>
					</ul>
					<div className="actions">
						<a className="button secondary" href="/">
							Back to the start
						</a>
					</div>
				</div>
			</>
		);
	}
	return <Opened walletId={walletId} sub={sub} arg={arg} />;
}

function Opened({ walletId, sub, arg }: { walletId: string; sub: WalletPage; arg?: string }) {
	const ctx = useMemo(() => {
		const saved = load(walletId)!;
		const keys = deriveWalletKeys(walletId, hexToBytes(saved.secret));
		const session = new SetupSession(new RelayClient(relayUrl(), keys), keys, saved.state, (state) => void updateWallet(walletId, (cur) => ({ ...cur, state })));
		// Read-modify-write one member's entry, so members never overwrite each other.
		const persistOther = (k: number, change: Partial<{ state: SetupState; signer: SignerState }>) => {
			updateWallet(walletId, (cur) => {
				const alone = [...(cur.alone ?? [])];
				alone[k] = { ...alone[k]!, ...change };
				return { ...cur, alone };
			});
		};
		const wallet: Omit<WalletProps, "sub" | "arg"> = {
			walletId,
			secret: saved.secret,
			session,
			signer: saved.signer ?? { nonces: {} },
			persistSigner: (signer) => void updateWallet(walletId, (cur) => ({ ...cur, signer })),
			reload: () => {
				// Removed from this device mid-check: nothing to reload, and nothing is written back.
				const cur = load(walletId);
				return { signer: cur?.signer ?? { nonces: {} }, alone: cur?.alone?.map((o) => ({ signer: o.signer ?? { nonces: {} } })) };
			},
			alone: saved.alone?.map((o, k) => ({
				session: new SetupSession(new RelayClient(relayUrl(), keys), keys, o.state, (state) => persistOther(k, { state })),
				signer: o.signer ?? { nonces: {} },
				persistSigner: (signer: SignerState) => persistOther(k, { signer }),
			})),
		};
		return { session, wallet, invite: formatInvite(`${location.origin}${location.pathname}`, { walletId, secret: hexToBytes(saved.secret) }) };
	}, [walletId]);

	const s = ctx.session.state;
	// Setup already finished on this device: the key share, team key and view key are stored here.
	const [ready, setReady] = useState(Boolean(s.key && s.groupKey && s.viewKey && s.params));
	if (ready) return <Wallet {...ctx.wallet} sub={sub} arg={arg} invite={ctx.invite} signer={load(walletId)?.signer ?? ctx.wallet.signer} />;
	return <Setup walletId={walletId} session={ctx.session} invite={ctx.invite} onReady={() => setReady(true)} />;
}

const STEPS = ["Join", "Check codes", "Make the key", "Ready"] as const;
const stepIndex = (st: SetupStatus | undefined) =>
	!st || st.step === "claiming" || st.step === "waiting-for-members" ? 0 : st.step === "check-codes" ? 1 : st.step === "generating" ? 2 : 3;

function Setup({ walletId, session, invite, onReady }: { walletId: string; session: SetupSession; invite: string; onReady: () => void }) {
	const [st, setSt] = useState<SetupStatus>();
	const [error, setError] = useState("");
	const [copied, setCopied] = useState(false);
	const [lane] = useState(oneAtATime);
	// a member's tap is being handled: the code buttons wait, so a stray second tap cannot queue
	const [checking, setChecking] = useState(false);

	// A poll is skipped while a step runs; a member's tap waits its turn and is never dropped.
	const tick = (action?: () => Promise<SetupStatus>) => {
		if (action) setChecking(true);
		return lane.run(async () => {
			try {
				const next = await (action ? action() : session.step());
				setError("");
				if (next.step === "ready") return onReady();
				setSt(next);
			} catch (e) {
				setError((e as Error).message);
				console.error("setup step failed", e);
			} finally {
				if (action) setChecking(false);
			}
		}, !action);
	};

	// biome-ignore lint/correctness/useExhaustiveDependencies: one poll loop per setup session; tick reads the session itself.
	useEffect(() => {
		void tick();
		const timer = setInterval(() => {
			const s = session.state;
			// Keep reading until ready or stopped; a code check waits for the member.
			if (!s.stopped && !(s.key && s.groupKey && session.lastStatus?.step === "ready")) void tick();
		}, POLL_MS);
		return () => clearInterval(timer);
	}, [session]);

	const s = session.state;
	const at = stepIndex(st);
	return (
		<>
			<PageHead title={s.params?.name || "Joining a wallet"} badge={walletId}>
				{s.params ? (
					<p className="muted">
						{s.params.threshold} of {s.params.total} approvals needed · you are {s.myName}
						{s.seat ? ` (seat ${s.seat})` : ""}
					</p>
				) : null}
			</PageHead>
			<Stepper label="Setup steps" steps={STEPS} at={at} />
			{error ? (
				<div className="notice warn" role="alert">
					Could not reach the relay: {error}. Retrying…
				</div>
			) : null}
			{st?.step === "claiming" || !st ? (
				<div className="card">
					<p>Taking a seat…</p>
					<div className="working" />
				</div>
			) : null}
			{st?.step === "waiting-for-members" ? (
				<div className="card">
					<h2>{st.total ? `Waiting for members: ${st.joined} of ${st.total} joined` : "Waiting for the wallet's creator…"}</h2>
					<p>Send this link privately to each teammate, in a chat you trust. Anyone with it can try to join.</p>
					<div className="link-box" id="invite-link">
						{invite}
					</div>
					<button
						type="button"
						className="secondary"
						onClick={() => {
							void navigator.clipboard?.writeText(invite);
							setCopied(true);
						}}
					>
						{copied ? "Copied" : "Copy link"}
					</button>
				</div>
			) : null}
			{st?.step === "check-codes" ? (
				<>
					<div className="card">
						<h2>Check each other's codes</h2>
						<p>Read your code out to your teammates, on a call or in person:</p>
						<p className="code" id="my-code">
							{st.myCode}
						</p>
					</div>
					{st.pending.map((p) => (
						<div className="card" key={p.seat} data-seat={p.seat}>
							<h2>Which code is {p.name} reading out?</h2>
							<div className="choices">
								{p.choices.map((c) => (
									<button type="button" key={c} className="secondary" data-code={c} disabled={checking} onClick={() => tick(() => session.confirm(p.seat, c))}>
										{c}
									</button>
								))}
								<button type="button" className="secondary" data-code="none" disabled={checking} onClick={() => tick(() => session.confirm(p.seat, null))}>
									None of these
								</button>
							</div>
							<p className="muted" role="status">
								{checking ? "Checking…" : "If none match, someone else may have your link. Setup stops and nothing is shared."}
							</p>
						</div>
					))}
				</>
			) : null}
			{st?.step === "generating" ? (
				<div className="card">
					<p>Making the team key together. Keep this page open until every teammate finishes.</p>
					<div className="working" />
				</div>
			) : null}
			{st?.step === "stopped" ? (
				<div className="notice error" id="stopped" role="alert">
					<div>
						<strong>Setup stopped</strong>
						{st.reason}
					</div>
				</div>
			) : null}
		</>
	);
}

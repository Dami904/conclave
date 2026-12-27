"use client";
// A member's new device, opened from a repair link a teammate made: it asks the
// team to rebuild this seat's share, shows the code to read out, and waits.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { useEffect, useMemo, useState } from "react";
import { newBoxKey } from "../../src/core/box";
import { parseRepairLink } from "../../src/core/invite";
import { RelayClient } from "../../src/core/relayClient";
import { finishRepair, repairCode, repairViews, requestId } from "../../src/core/repairFlow";
import { deriveWalletKeys, newSeatKey, seal } from "../../src/core/seal";
import { SetupSession } from "../../src/core/setupSession";
import { memberNames } from "../lib/names";
import { readSecure, writeSecure } from "../lib/vault";
import { device, load, relayUrl, save } from "../lib/wallets";
import { SetUpLock, useVault } from "./Lock";
import { PageHead } from "./Pages";

interface Pending {
	walletId: string;
	secret: string;
	seat: number;
	signSecret: string;
	signPublic: string;
	boxSecret: string;
	boxPublic: string;
}
const pendingPrefix = () => `conclave${device() ? `:${device()}` : ""}:repair:`;
const pendingKey = (walletId: string) => `${pendingPrefix()}${walletId}`;

/** A repair this device already asked for (the link left the address bar once read). */
function resumable(): Pending | undefined {
	const k = Object.keys(localStorage).find((x) => x.startsWith(pendingPrefix()));
	return k ? readSecure<Pending>(k) : undefined;
}

/** Sends (or re-sends) the request; the relay slot is bound to the new key, so a repeat lands in the same place. */
async function sendRequest(client: RelayClient, keys: ReturnType<typeof deriveWalletKeys>, p: Pending, name: string) {
	const path = `repair/${p.seat}/${requestId(p.signPublic)}/request`;
	await client.put(path, seal(keys, path, p.seat, hexToBytes(p.signSecret), { name, sign: p.signPublic, box: p.boxPublic }));
}

/** A read-only session: it opens and checks documents but never writes. */
const readerState = (walletId: string) => ({ walletId, myName: "", role: "joiner" as const, signSecret: bytesToHex(newSeatKey().secret), boxSecret: "", boxPublic: "", choices: {}, confirmed: [] });

export function RepairDevice({ hash }: { hash: string }) {
	const vault = useVault();
	const locked = vault.locked;
	const link = useMemo(() => {
		try {
			if (hash === "repair") {
				if (locked) return "Unlock this device to continue the repair.";
				const p = resumable();
				if (!p) return "Open the repair link your teammate sent you again.";
				return { walletId: p.walletId, secret: hexToBytes(p.secret), seat: p.seat };
			}
			return parseRepairLink(hash);
		} catch (e) {
			return (e as Error).message;
		}
	}, [hash, locked]);
	const [pending, setPending] = useState<Pending>();
	const [status, setStatus] = useState<{
		name?: string;
		approvals: number;
		threshold?: number;
		helping: boolean;
		waitingFor: string[];
		conflict: boolean;
		/** The relay has the request but it no longer counts (members marked it not yours, or it was withdrawn). */
		dismissed?: boolean;
	}>({
		approvals: 0,
		helping: false,
		waitingFor: [],
		conflict: false,
	});
	const [error, setError] = useState("");
	/** Reads since the request was made; a repair still waiting after many is offered a way out. */
	const [polls, setPolls] = useState(0);
	const [pollError, setPollError] = useState("");

	useEffect(() => {
		if (typeof link === "string" || vault.locked || !vault.exists) return;
		if (load(link.walletId)) {
			location.replace(`#w=${link.walletId}`);
			return;
		}
		const p = readSecure<Pending>(pendingKey(link.walletId));
		setPending(p);
		// Once the request is saved (sealed) on this device, the link leaves the address bar and history.
		if (p && hash !== "repair") history.replaceState(null, "", `${location.pathname}${location.search}#repair`);
	}, [link, hash, vault.locked, vault.exists]);

	const keys = useMemo(() => (typeof link === "string" ? undefined : deriveWalletKeys(link.walletId, link.secret)), [link]);

	// Poll the relay: approvals, then the helpers' parts.
	useEffect(() => {
		if (!keys || typeof link === "string") return;
		let stop = false;
		const client = new RelayClient(relayUrl(), keys);
		const reader = new SetupSession(client, keys, readerState(link.walletId));
		const run = async () => {
			try {
				await reader.refresh();
				const docs = reader.docs;
				const threshold = Number((docs.find((d) => d.path === "params")?.body as { threshold?: number })?.threshold) || undefined;
				const names = memberNames(docs);
				const name = names.get(link.seat);
				const rid = pending ? requestId(pending.signPublic) : "";
				const mine = pending && threshold ? repairViews(docs, threshold).find((v) => v.seat === link.seat && v.rid === rid) : undefined;
				setStatus({
					name,
					threshold,
					approvals: mine?.approvers.length ?? 0,
					helping: !!mine?.helpers,
					waitingFor: (mine?.helpers ?? []).filter((j) => !mine?.sums.has(j)).map((j) => names.get(j) ?? `seat ${j}`),
					conflict: !!mine?.conflict,
					dismissed: !!threshold && !mine && docs.some((d) => d.path === `repair/${link.seat}/${rid}/request`),
				});
				// The request is saved here before it is sent; if the relay does not show it (a send
				// that failed or timed out), send it again. "taken" then means it did land.
				if (pending && !docs.some((d) => d.path === `repair/${link.seat}/${rid}/request`)) {
					if (reader.rejected.some((r) => r.path === `repair/${link.seat}/${rid}/request`)) throw new Error("Someone else's document holds this request's place on the relay. Start over.");
					await sendRequest(client, keys, pending, name ?? "");
				}
				if (pending && threshold) {
					const state = finishRepair(pending, docs, threshold);
					if (state) {
						save(link.walletId, { secret: pending.secret, state });
						localStorage.removeItem(pendingKey(link.walletId));
						location.replace(`#w=${link.walletId}`);
						return;
					}
				}
				setPolls((n) => n + 1);
				setPollError("");
			} catch (e) {
				console.error("repair: reading the relay failed", { walletId: link.walletId, seat: link.seat, error: e });
				setPollError((e as Error).message);
			}
			if (!stop) setTimeout(() => void run(), 4000);
		};
		void run();
		return () => {
			stop = true;
		};
	}, [keys, pending, link]);

	if (typeof link === "string") {
		return (
			<>
				<PageHead title="This repair link does not work" />
				<div className="card">
					<p>{link}</p>
				</div>
			</>
		);
	}
	if (!vault.exists) {
		return (
			<>
				<PageHead title="Repair your seat" />
				<SetUpLock why="Your teammates are about to rebuild your share of the key on this device." />
			</>
		);
	}

	/** New keys, saved (sealed) before anything is sent, so a reload or a lost answer keeps them. */
	const freshRequest = (): Pending => {
		const sign = newSeatKey();
		const box = newBoxKey();
		return {
			walletId: link.walletId,
			secret: bytesToHex(link.secret),
			seat: link.seat,
			signSecret: bytesToHex(sign.secret),
			signPublic: bytesToHex(sign.publicKey),
			boxSecret: bytesToHex(box.secret),
			boxPublic: bytesToHex(box.publicKey),
		};
	};

	const send = async (p: Pending) => {
		try {
			await sendRequest(new RelayClient(relayUrl(), keys!), keys!, p, status.name ?? "");
		} catch (e) {
			// Unknown, not failed: the page keeps checking and sends it again if it is not there.
			console.error("repair: sending the request failed", { walletId: link.walletId, seat: link.seat, error: e });
		}
	};

	const ask = async () => {
		try {
			// Never replace a saved request here: its keys may already be approved.
			if (readSecure<Pending>(pendingKey(link.walletId))) return;
			const p = freshRequest();
			writeSecure(pendingKey(link.walletId), p);
			setPending(p);
			history.replaceState(null, "", `${location.pathname}${location.search}#repair`);
			await send(p);
		} catch (e) {
			console.error("repair: asking failed", { walletId: link.walletId, seat: link.seat, error: e });
			setError((e as Error).message);
		}
	};

	/**
	 * Gives up the current request and asks again with new keys. An unfinished request the
	 * relay shows is withdrawn first, and the old keys are kept until the withdrawal is seen.
	 * A request that already has its approvals cannot be withdrawn; asking again then simply
	 * starts a new one (those approvals no longer count for this device).
	 */
	const startOver = async () => {
		if (!pending) return;
		try {
			const client = new RelayClient(relayUrl(), keys!);
			const rid = requestId(pending.signPublic);
			const read = async () => {
				const reader = new SetupSession(client, keys!, readerState(link.walletId));
				await reader.refresh();
				return reader.docs;
			};
			let docs = await read();
			const threshold = Number((docs.find((d) => d.path === "params")?.body as { threshold?: number })?.threshold) || 2;
			const mine = repairViews(docs, threshold).find((v) => v.seat === link.seat && v.rid === rid);
			const visible = docs.some((d) => d.path === `repair/${link.seat}/${rid}/request`);
			// Visible but no longer listed: already withdrawn or rejected by members, so nothing to withdraw.
			if (visible && mine && !mine.helpers) {
				const path = `repair/${link.seat}/${rid}/withdraw`;
				await client.put(path, seal(keys!, path, link.seat, hexToBytes(pending.signSecret), { rid }));
				docs = await read();
				const after = repairViews(docs, threshold).find((v) => v.seat === link.seat && v.rid === rid);
				if (after?.helpers) {
					// The last approval landed first: these keys are the approved ones, so keep them.
					setError("Your request was approved just now. Keep this page open; your share is being rebuilt.");
					return;
				}
				if (after) throw new Error("the relay did not take the withdrawal; nothing was changed");
			}
			const p = freshRequest();
			writeSecure(pendingKey(link.walletId), p); // replaces the old keys only now
			setPending(p);
			setPolls(0);
			setError(visible ? "" : "Your earlier request never reached the relay. If it shows up later, your teammates can mark it as not yours.");
			await send(p);
		} catch (e) {
			console.error("repair: starting over failed", { walletId: link.walletId, seat: link.seat, error: e });
			setError(`Could not start over (${(e as Error).message}). Try again.`);
		}
	};

	return (
		<>
			<PageHead title={`Repair ${status.name ? `${status.name}'s` : "your"} seat`} />
			{error || pollError ? (
				<p className="notice error" role="alert">
					{error || pollError}
				</p>
			) : null}
			{!pending ? (
				<div className="card">
					<h2>Ask your teammates</h2>
					<p className="muted">
						This link is for seat {link.seat}
						{status.name ? ` (${status.name})` : ""}. Your teammates rebuild that seat's share of the key on this device; nobody else learns it, and the wallet stays the
						same.
					</p>
					<div className="actions">
						<button type="button" id="ask-repair" onClick={() => void ask()}>
							Ask to repair my seat
						</button>
					</div>
				</div>
			) : (
				<div className="card" id="repair-waiting">
					<h2>Read this code to a teammate</h2>
					<p className="repair-big mono" id="repair-code">
						{repairCode(link.walletId, link.seat, { sign: pending.signPublic, box: pending.boxPublic })}
					</p>
					<p className="muted">
						Call or meet them. They open the wallet's Members page and approve only if their screen shows this exact code.{" "}
						{status.threshold ? `${status.approvals} of ${status.threshold} approvals so far.` : ""}
					</p>
					{status.dismissed ? (
						<p className="notice error">
							Your teammates marked this request as not yours, so it can no longer be approved. If it is yours, start over and read them the new code.
						</p>
					) : null}
					{status.conflict ? (
						<p className="notice error">Another request for this seat is open, so nobody can approve. If it is not yours, tell your teammates; then start over.</p>
					) : null}
					{status.helping ? (
						<p className="notice ok">
							Approved. Rebuilding your share; keep this page open.
							{status.waitingFor.length ? ` Waiting for ${status.waitingFor.join(", ")} to open the wallet.` : ""}
						</p>
					) : null}
					<div className="working" />
					{!status.helping ? (
						<div className="actions">
							<button type="button" className="secondary" id="start-over" onClick={() => void startOver()}>
								Start over with a new code
							</button>
						</div>
					) : polls > 45 || pollError ? (
						<div className="actions">
							<p className="hint">Still not finished? You can ask again with a new code. Your teammates then approve again; the approvals so far no longer count.</p>
							<button type="button" className="secondary" id="start-over" onClick={() => void startOver()}>
								Ask again with a new code
							</button>
						</div>
					) : null}
				</div>
			)}
		</>
	);
}

"use client";
// Security and recovery: the device lock, how a lost device gets repaired, and
// optional backup files.
import { useState } from "react";
import { openBackup, sealBackup } from "../../src/core/backup";
import { notifyOn, notifySupported, turnNotifyOff, turnNotifyOn } from "../lib/notify";
import { load, restoreWallet, savedWallets } from "../lib/wallets";
import { LockSettings, PassphraseForm, useBusy, useVault } from "./Lock";
import { PageHead } from "./Pages";

export function Security() {
	const vault = useVault();
	return (
		<>
			<PageHead title="Security & recovery" />
			<LockSettings />
			<Notifications />
			<section className="card" id="recovery">
				<h2>If a device is lost</h2>
				<p>
					<b>Enough teammates</b> can rebuild a lost member's share on their new device: a teammate makes a repair link on the wallet's Members page, the member opens
					it on the new device, and the approvers compare a code with them. The rebuilt share is exactly the old one, so the wallet, its address and its money stay
					the same; the old device's key is retired for that wallet.
				</p>
				<p className="muted">
					This needs as many other members as a payment needs approvals: a wallet where every member must approve cannot repair a lost member, so keep a
					backup file of each share there. While a device is missing, the wallet keeps working if the others still make up enough approvals. Lock every device: a stolen share is one vote, not the
					wallet, but repair it soon.
				</p>
			</section>
			{vault.exists ? (
				<Backups />
			) : (
				<section className="card" id="backups">
					<h2>Backup files (optional)</h2>
					<p className="muted">Making or restoring a backup needs the device lock: set it at the top of this page first.</p>
				</section>
			)}
		</>
	);
}

function Backups() {
	const vault = useVault();
	const [backing, setBacking] = useState<string>();
	const [restoreText, setRestoreText] = useState<string>();
	const [done, setDone] = useState("");
	const { busy, error, run } = useBusy();
	const wallets = vault.unlocked ? savedWallets().filter((w) => !w.saved.alone && w.saved.state.key) : [];

	const download = (walletId: string, pass: string) =>
		run(async () => {
			const saved = load(walletId)!;
			const file = await sealBackup({ secret: saved.secret, state: saved.state }, pass);
			const a = document.createElement("a");
			a.href = URL.createObjectURL(new Blob([file], { type: "application/json" }));
			a.download = `conclave-backup-${walletId.slice(0, 8)}.json`;
			a.click();
			setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
			setBacking(undefined);
			setDone("Backup saved. Keep the file and its passphrase apart.");
		});

	const restore = (pass: string) =>
		run(async () => {
			const { walletId, saved } = await openBackup(restoreText!, pass);
			restoreWallet(walletId, { secret: saved.secret, state: saved.state });
			setRestoreText(undefined);
			location.hash = `w=${walletId}`;
		});

	return (
		<section className="card" id="backups">
			<h2>Backup files (optional)</h2>
			<p className="muted">
				Repair through teammates is the main way back. A backup file is for when not enough of them can help. It holds this device's share of one wallet, sealed
				with its own passphrase; it never holds one-time signing values. Restore it only when the original device is gone for good: two live devices on one seat
				get in each other's way.
			</p>
			{error ? (
				<p className="notice error" role="alert">
					{error}
				</p>
			) : null}
			{done ? <p className="notice ok">{done}</p> : null}
			{vault.locked ? <p className="hint">Unlock this device to make or restore backups.</p> : null}
			{wallets.length ? (
				<ul className="list" id="backup-wallets">
					{wallets.map((w) => (
						<li key={w.id}>
							<div className="grow">
								<b>{w.saved.state.params?.name ?? "Wallet"}</b> <span className="muted">seat {w.saved.state.seat}</span>
							</div>
							<button
								type="button"
								className="secondary"
								data-backup={w.id}
								onClick={() => {
									setDone("");
									setBacking(w.id);
								}}
							>
								Make a backup
							</button>
						</li>
					))}
				</ul>
			) : vault.unlocked ? (
				<p className="hint">No team wallets on this device yet (demo wallets are not backed up).</p>
			) : null}
			{backing ? (
				<PassphraseForm id="backup-pass" label="A passphrase for this file (not your device lock's)" button="Download backup" busy={busy} confirm onSubmit={(p) => void download(backing, p)} />
			) : null}
			{vault.unlocked ? (
				<>
					<h3>Restore a backup</h3>
					<input
						type="file"
						id="restore-file"
						accept="application/json,.json"
						onChange={(e) => {
							const f = e.target.files?.[0];
							if (f) void run(async () => setRestoreText(await f.text()));
						}}
					/>
					{restoreText ? <PassphraseForm id="restore-pass" label="The file's passphrase" button="Restore" busy={busy} onSubmit={(p) => void restore(p)} /> : null}
				</>
			) : null}
		</section>
	);
}

function Notifications() {
	const [on, setOn] = useState(notifyOn);
	const [error, setError] = useState("");
	if (!notifySupported()) return null;
	return (
		<section className="card" id="notifications">
			<h2>Notifications</h2>
			<p className="muted">
				While Conclave is open in a background tab, this browser can tell you when a payment is waiting for your approval. The note names nothing: no wallet, amount or
				recipient. Nothing is sent to any server.
			</p>
			{error ? (
				<p className="notice error" role="alert">
					{error}
				</p>
			) : null}
			<div className="actions">
				{on ? (
					<button
						type="button"
						className="secondary"
						onClick={() => {
							turnNotifyOff();
							setOn(false);
						}}
					>
						Turn notifications off
					</button>
				) : (
					<button
						type="button"
						onClick={() =>
							void turnNotifyOn()
								.then(() => {
									setOn(true);
									setError("");
								})
								.catch((e) => setError((e as Error).message))
						}
					>
						Turn notifications on
					</button>
				)}
			</div>
		</section>
	);
}

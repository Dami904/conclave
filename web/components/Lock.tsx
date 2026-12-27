"use client";
// The device lock: set it up (before a real wallet's key share is saved), unlock
// it, and manage it on the Security page.
import { useEffect, useState } from "react";
import { MIN_PASSPHRASE } from "../../src/core/vault";
import { passkeysAvailable } from "../lib/passkey";
import { addDevicePasskey, hasVault, isLocked, isUnlocked, lockNow, onVault, setPassphrase, unlockPasskey, unlockPassphrase, vaultHeader } from "../lib/vault";

/** Re-renders when this tab locks, unlocks or sets up its lock. */
export function useVault() {
	const [, bump] = useState(0);
	useEffect(() => onVault(() => bump((n) => n + 1)), []);
	return { exists: hasVault(), locked: isLocked(), unlocked: isUnlocked(), header: vaultHeader() };
}

export function useBusy() {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const run = async (fn: () => Promise<void>) => {
		setBusy(true);
		setError("");
		try {
			await fn();
		} catch (e) {
			console.error("device lock action failed", e);
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	};
	return { busy, error, run };
}

export function PassphraseForm({ id, label, button, onSubmit, busy, confirm }: { id: string; label: string; button: string; onSubmit: (p: string) => void; busy: boolean; confirm?: boolean }) {
	const [pass, setPass] = useState("");
	const [again, setAgain] = useState("");
	const mismatch = confirm && again.length > 0 && again !== pass;
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				if (!mismatch) onSubmit(pass);
			}}
		>
			<label htmlFor={id}>{label}</label>
			<input id={id} type="password" autoComplete={confirm ? "new-password" : "current-password"} value={pass} onChange={(e) => setPass(e.target.value)} />
			{confirm ? (
				<>
					<label htmlFor={`${id}-again`}>Type it again</label>
					<input id={`${id}-again`} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
					{mismatch ? <p className="hint public">The two do not match.</p> : null}
				</>
			) : null}
			<div className="actions">
				<button type="submit" id={`${id}-submit`} disabled={busy || !pass || (confirm && again !== pass)}>
					{button}
				</button>
			</div>
		</form>
	);
}

/** Shown before a real wallet's key share is saved on a device with no lock. */
export function SetUpLock({ why }: { why: string }) {
	const { busy, error, run } = useBusy();
	return (
		<div className="card" id="set-up-lock">
			<h2>First, lock this device</h2>
			<p className="muted">
				{why} A lock seals every wallet on this device with a key that only your passkey or passphrase opens; neither leaves this browser.
			</p>
			{error ? (
				<p className="notice error" role="alert">
					{error}
				</p>
			) : null}
			{passkeysAvailable() ? (
				<div className="actions">
					<button type="button" id="lock-passkey" disabled={busy} onClick={() => void run(addDevicePasskey)}>
						Use a passkey (fingerprint, face or PIN)
					</button>
				</div>
			) : null}
			<PassphraseForm id="lock-passphrase" label={`Or a passphrase (at least ${MIN_PASSPHRASE} characters)`} button="Lock with this passphrase" confirm busy={busy} onSubmit={(p) => void run(() => setPassphrase(p))} />
			<p className="hint">If you forget it and lose the passkey, this device's share is gone, but enough teammates can repair it on a new device.</p>
		</div>
	);
}

/** The whole page while this device is locked. */
export function UnlockPage() {
	const { header } = useVault();
	const { busy, error, run } = useBusy();
	const hasPasskey = !!header?.methods.some((m) => m.kind === "passkey");
	const hasPassphrase = !!header?.methods.some((m) => m.kind === "passphrase");
	return (
		<main className="unlock">
			<div className="card">
				<p className="eyebrow">Conclave</p>
				<h1>This device is locked</h1>
				<p className="muted">Your wallets' key shares are sealed. Unlock to open them; closing the tab locks it again.</p>
				{error ? (
					<p className="notice error" role="alert" id="unlock-error">
						{error}
					</p>
				) : null}
				{hasPasskey ? (
					<div className="actions">
						<button type="button" id="unlock-passkey" disabled={busy} onClick={() => void run(unlockPasskey)}>
							Unlock with passkey
						</button>
					</div>
				) : null}
				{hasPassphrase ? <PassphraseForm id="unlock-passphrase" label="Passphrase" button="Unlock" busy={busy} onSubmit={(p) => void run(() => unlockPassphrase(p))} /> : null}
				{busy ? <div className="working" /> : null}
			</div>
		</main>
	);
}

/** The lock part of the Security page. */
export function LockSettings() {
	const { exists, header } = useVault();
	const { busy, error, run } = useBusy();
	const [done, setDone] = useState("");
	const passkeys = header?.methods.filter((m) => m.kind === "passkey").length ?? 0;
	const hasPassphrase = !!header?.methods.some((m) => m.kind === "passphrase");
	if (!exists) return <SetUpLock why="Nothing on this device is sealed yet." />;
	return (
		<div className="card">
			<h2>Device lock</h2>
			<p className="muted">
				On: {passkeys ? `${passkeys} passkey${passkeys > 1 ? "s" : ""}` : "no passkey"}
				{hasPassphrase ? " and a passphrase" : ""}. Every wallet on this device is sealed.
			</p>
			{!hasPassphrase ? (
				<p className="hint" id="passkey-only">
					Only a passkey opens this device. If that passkey is deleted or its device lost, add a passphrase below so you are not locked out.
				</p>
			) : null}
			{error ? (
				<p className="notice error" role="alert">
					{error}
				</p>
			) : null}
			{done ? (
				<p className="notice ok" role="status">
					{done}
				</p>
			) : null}
			<div className="actions">
				{passkeysAvailable() ? (
					<button type="button" className="secondary" id="add-passkey" disabled={busy} onClick={() =>
							void run(async () => {
								await addDevicePasskey();
								setDone("Passkey added.");
							})
						}>
						Add a passkey
					</button>
				) : null}
				<button type="button" className="secondary" id="lock-now" onClick={lockNow}>
					Lock now
				</button>
			</div>
			<PassphraseForm
				id="change-passphrase"
				label={hasPassphrase ? "New passphrase" : `Add a passphrase (at least ${MIN_PASSPHRASE} characters)`}
				button={hasPassphrase ? "Change passphrase" : "Add passphrase"}
				confirm
				busy={busy}
				onSubmit={(p) =>
					void run(async () => {
						await setPassphrase(p);
						setDone("Passphrase saved.");
					})
				}
			/>
		</div>
	);
}

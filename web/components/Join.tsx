"use client";
import { SetUpLock, useVault } from "./Lock";
import { bytesToHex } from "@noble/hashes/utils.js";
import { useEffect, useState } from "react";
import { parseInvite } from "../../src/core/invite";
import { startJoiner } from "../../src/core/setup";
import { load, save } from "../lib/wallets";
import { PageHead } from "./Pages";

export function Join({ hash }: { hash: string }) {
	const [name, setName] = useState("");
	const vault = useVault();
	let invite: ReturnType<typeof parseInvite> | undefined;
	let problem = "";
	try {
		invite = parseInvite(hash);
	} catch (e) {
		problem = (e as Error).message;
	}

	useEffect(() => {
		// Already joined on this device: open the wallet (replace, so the secret leaves the history).
		if (invite && load(invite.walletId)) location.replace(`#w=${invite.walletId}`);
	}, [invite]);

	if (!invite) {
		return (
			<>
				<PageHead title="This link does not work" />
				<div className="card">
					<p>{problem}</p>
					<a href="/">Back to the start</a>
				</div>
			</>
		);
	}
	if (!vault.exists) {
		return (
			<>
				<PageHead title="Join a team wallet" />
				<SetUpLock why="Joining puts your share of the wallet's key on this device." />
			</>
		);
	}
	const join = () => {
		save(invite.walletId, { secret: bytesToHex(invite.secret), state: startJoiner(invite.walletId, name.trim() || "Member") });
		// Replace, so the secret part of the link does not stay in this tab's history.
		location.replace(`#w=${invite.walletId}`);
	};
	return (
		<>
			<PageHead title="Join a team wallet" />
			<div className="card">
				<p>Spending will need approvals from several members, including you. Your device will hold one share of the key.</p>
				<label htmlFor="my-name">Your name (shown to teammates)</label>
				<input id="my-name" maxLength={24} placeholder="e.g. Bob" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
				<div className="actions">
					<button type="button" onClick={join}>
						Join
					</button>
				</div>
			</div>
		</>
	);
}

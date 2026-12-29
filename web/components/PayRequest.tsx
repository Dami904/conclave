"use client";
// Opening a payment request link: shows what is asked, and starts a proposal in the
// wallet the payer picks. Nothing is paid until that wallet's team approves.
import { useMemo } from "react";
import { nameFor } from "../../src/core/contacts";
import { parsePayRequest } from "../../src/core/payRequest";
import { short, xlm } from "../../src/core/proposal";
import { checkCode } from "../lib/paymentWords";
import { stashRequest } from "../lib/payRequest";
import { walletHref } from "../lib/route";
import { savedWallets } from "../lib/wallets";
import { useContacts } from "./AddressBook";
import { useVault } from "./Lock";
import { PageHead } from "./Pages";
import { parseReceiveAddress } from "../../src/core/noteBox";
import { assetOf } from "../../src/core/assets";

export function PayRequestPage({ hash }: { hash: string }) {
	const vault = useVault();
	const contacts = useContacts();
	const request = useMemo(() => {
		try {
			return parsePayRequest(hash);
		} catch (e) {
			return (e as Error).message;
		}
	}, [hash]);
	if (typeof request === "string") {
		return (
			<>
				<PageHead title="This request does not work" />
				<div className="card">
					<p>{request}</p>
				</div>
			</>
		);
	}
	// A private payment lands in the payer's pool, so only wallets of the address's asset can pay it.
	const asset = parseReceiveAddress(request.to).asset ?? "XLM";
	const ready = savedWallets().filter((w) => w.saved.state.key && w.saved.state.groupKey);
	const wallets = ready.filter((w) => assetOf(w.saved.state.params) === asset);
	const known = nameFor(contacts, request.to);
	return (
		<>
			<PageHead title={request.amount ? `${xlm(request.amount, asset)} asked` : `A payment in ${asset} asked`} />
			<div className="grid wide-narrow">
				<section className="card" id="request-details">
					<h2>What is asked</h2>
					<dl className="facts">
						<dt>To</dt>
						<dd>{known ? <b>{known}</b> : <span className="muted">An address not in your address book</span>}</dd>
						<dt>Address</dt>
						<dd className="mono">{short(request.to)}</dd>
						<dt>Check code</dt>
						<dd>
							<b id="request-check-code">{checkCode(request.to)}</b> <span className="muted">(ask the person who sent the link to read theirs)</span>
						</dd>
						<dt>Amount</dt>
						<dd>{request.amount ? xlm(request.amount, asset) : `You choose (in ${asset})`}</dd>
						{request.note ? (
							<>
								<dt>Their note</dt>
								<dd>{request.note}</dd>
							</>
						) : null}
					</dl>
					<p className="hint">Anyone can make a request link. Check the address with the person who sent it before your team approves.</p>
				</section>
				<section className="card" id="request-pay">
					<h2>Pay from</h2>
					{wallets.length ? (
						<div className="actions column">
							{wallets.map((w) => (
								<button
									type="button"
									key={w.id}
									data-pay-from={w.id}
									onClick={() => {
										stashRequest(request);
										location.hash = walletHref(w.id, "pay").slice(1);
									}}
								>
									{w.saved.state.params?.name ?? "Wallet"}
									{w.saved.alone ? " (demo)" : ""}
								</button>
							))}
						</div>
					) : (
						<p className="muted">
							{ready.length
								? `None of the wallets on this device holds ${asset}, and only a ${asset} wallet can pay this address.`
								: `No wallet on this device yet${vault.locked ? " that is unlocked" : ""}. Open the request on the device that holds your team's wallet.`}
						</p>
					)}
					<p className="muted">This starts a new private payment with these details filled in; your team approves it as usual.</p>
				</section>
			</div>
		</>
	);
}

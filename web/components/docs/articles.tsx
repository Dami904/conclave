// The docs' text: one body per section listed in web/lib/docsIndex.ts (a test checks that every section has one).
// Facts here follow README.md, docs/THREAT_MODEL.md and docs/LIMITATIONS.md; change them together.
import type { ReactNode } from "react";
import deployment from "../../../deployments/testnet.json";
import { ASSETS, amountText, poolsOf } from "../../../src/core/assets";
import { BuildMark, QUESTIONS } from "../Help";
import { PrivacyTable } from "../Home";

const EXPLORER = "https://stellar.expert/explorer/testnet/contract/";
const Doc = ({ to, children }: { to: string; children: ReactNode }) => <a href={`#docs/${to}`}>{children}</a>;
const Contract = ({ id }: { id: string }) => (
	<a className="mono" href={`${EXPLORER}${id}`} target="_blank" rel="noopener noreferrer">
		{id.slice(0, 8)}…{id.slice(-6)}
	</a>
);

export const ARTICLES: Record<string, Record<string, ReactNode>> = {
	"first-steps": {
		what: (
			<>
				<p>
					Conclave is a wallet a team shares. Money sits in a private pool on Stellar, and a payment leaves it only when enough members have
					approved it, each from their own device. No member, and not us, ever holds the whole key. Outsiders see that the pool was used, but not
					the amount, who was paid, or who in the team approved.
				</p>
				<p>It runs on Stellar testnet with test money only, and nothing in it has been audited. Do not use it with anything of value.</p>
			</>
		),
		alone: (
			<>
				<p>
					On the home page, press <b>Try it alone</b>. This browser then plays all three members of a 2-of-3 wallet, so you can see the whole
					flow without other people. A guide on the wallet's page walks you through four steps: add test money, cash some out, pay a second demo
					privately, and look at what outsiders saw. Each step is ticked only once its transaction has really gone through.
				</p>
				<p className="muted">A demo browser holds every member's share, so it could spend alone. That is fine for trying, and wrong for anything real.</p>
				<p>
					Finished with a demo? <b>Members &amp; device → Remove this demo wallet</b> takes it off this browser. Its test money stays in the pool.
				</p>
			</>
		),
		create: (
			<>
				<p>
					Press <a href="#new">Create a team wallet</a>, give it a name and choose who must agree: from 2 to 9 members, and how many of them must
					approve each payment (at least 2). Choose test XLM or test USDC; a wallet holds one asset for good.
				</p>
				<p>You get an invite link. Send it to each member privately: anyone who holds it can read the team's messages and balance.</p>
			</>
		),
		join: (
			<p>
				Open the invite link in your browser and choose the name the team will see. Every device then shows a short code for each member; read
				them out to each other on a call or in person. When every code matches, the devices make the wallet's key together and the wallet opens.
				If a code does not match, setup stops for the whole team: someone else may have the link (<Doc to="members">why codes matter</Doc>).
			</p>
		),
		need: (
			<ul>
				<li>A current browser on a phone or computer. No app store, no account, no email.</li>
				<li>Each member on their own device: that is what makes the rule mean something.</li>
				<li>A minute of patience per payment: the proof is made on the device that proposed it.</li>
			</ul>
		),
	},
	members: {
		shares: (
			<p>
				When a wallet is made, the members' devices run a key ceremony together (FROST, on the Baby Jubjub curve). Each device ends up with one
				share of the spending key. The whole key never exists: not on a device, not on our server. A payment needs signature parts from enough
				shares, and each part is made on its owner's device after they approve.
			</p>
		),
		rule: (
			<>
				<p>
					The rule is chosen when the wallet is made: any <i>t</i> of the <i>n</i> members can spend. A 2-of-3 wallet needs any two members; a
					3-of-5 wallet needs any three. Fewer than <i>t</i> members can do nothing with the money, however they try.
				</p>
				<p>
					The rule also says how many devices the team can lose: a wallet keeps working while at least <i>t</i> members still have their share,
					and a lost share can be rebuilt (<Doc to="security">keeping your share safe</Doc>).
				</p>
			</>
		),
		codes: (
			<p>
				An invite link travels through chat apps and email, where someone could copy it and join first, taking a seat as an impostor. So every
				device shows a short code for each seat, made from that seat's keys, and members compare them out loud. An impostor's code does not
				match the one the real member reads, and setup stops before any key is made.
			</p>
		),
		change: (
			<p>
				The members and the rule are part of the key itself, so they cannot be edited later. To add or remove someone, make a new wallet with
				the new members, then move the money across with approved private payments, in batches of up to five (a wallet holding many notes
				takes more than one round): <b>Members &amp; device → Change who is in this wallet</b>.
			</p>
		),
	},
	paying: {
		kinds: (
			<dl className="facts">
				<dt>Add money</dt>
				<dd>Test money enters the pool from the relayer's testnet funds. The amount is public as it enters; from then on it is hidden.</dd>
				<dt>Pay privately</dt>
				<dd>To another Conclave wallet's address. On Stellar it is a proof and two sealed notes: no amount, no recipient.</dd>
				<dt>Cash out</dt>
				<dd>To any Stellar account. The amount and the receiving account are public; who approved is not.</dd>
			</dl>
		),
		approve: (
			<p>
				A member proposes a payment, with a note only the members can read. Each member's device then rebuilds the payment from its own copy of
				the wallet and the pool's history, and shows it in plain words: how much, to whom, what stays. Approving adds that member's seal. Nothing
				is trusted from the proposer: a device that finds anything wrong refuses to sign. A wallet runs one payment at a time.
			</p>
		),
		send: (
			<>
				<p>
					Once enough seals are pressed, some of the members who approved are picked to sign, and their devices add their signature parts. If
					one of them goes quiet for 10 minutes, another member who approved steps in with fresh numbers.
				</p>
				<p>
					The proposer's device then makes a zero-knowledge proof in the browser (about a minute) that carries the team's signature, and our
					relayer submits it and pays the fee. When the pool accepts it, every member sees "Payment sent".
				</p>
			</>
		),
		expire: (
			<p>
				A payment stays open for 1, 6 or 24 hours, chosen when it is proposed (6 by default), and expires if it is not sent by then. The
				proposer, or as many members as it takes to approve, can call it off sooner. Calling off asks every member's device to stop; it cannot
				undo a payment already on its way. Either way, it can be proposed again.
			</p>
		),
		batches: (
			<p>
				Up to five payments can be approved together as a batch. They go out one after another, each checked and signed as its own payment.
				Approving a batch approves exactly that list and nothing else.
			</p>
		),
	},
	receiving: {
		address: (
			<p>
				A wallet's address starts <code>conclave2.</code> and is long, about 2,200 characters, because it carries a post-quantum encryption key:
				notes sent to it stay sealed even if quantum computers later break the older algorithms. The app shows a short form; always copy and
				share the whole address from <b>Receive</b>.
			</p>
		),
		requests: (
			<p>
				On <b>Receive</b>, make a payment request: a link or a QR code with your address and, if you like, an amount and a note. Another team
				opens it and their wallet starts that payment for them to approve. A request asks; it can never take money by itself.
			</p>
		),
		add: (
			<p>
				<b>New payment → Add money</b> brings test money into the pool, up to {amountText(ASSETS.XLM.maxDeposit, "XLM")} or{" "}
				{amountText(ASSETS.USDC.maxDeposit, "USDC")} at a time, within a daily budget per pool. It comes from our relayer's testnet funds (Circle's testnet faucet, for USDC). Its amount is
				public as it enters.
			</p>
		),
		"cash-out": (
			<p>
				<b>New payment → Cash out</b> sends money to any Stellar account (<code>G…</code>). It is public: the amount and the account show on
				Stellar, though not who approved. For USDC, the receiving account needs a USDC trustline, or Stellar refuses the payment.
			</p>
		),
		assets: (
			<p>
				A wallet holds test XLM or test USDC, chosen when it is made. Each asset has its own private pool, and a note only exists in the pool it
				was made in. So a USDC wallet's address starts <code>conclave2.usdc.</code>, and every member's device refuses to pay an address for
				the other asset: the money would land in a pool the recipient never reads.
			</p>
		),
	},
	messages: {
		room: (
			<p>
				Every wallet has a room for the team. Messages there are sealed for the wallet before they leave the device: our relay carries them but
				sees only their sizes and times. Anyone who holds the wallet's invite link can read and post, so keep that link among the members.
			</p>
		),
		threads: <p>Each payment has its own thread, under the payment, for the questions a payment raises before anyone presses a seal.</p>,
		direct: (
			<p>
				A direct chat is a conversation with one person, wallet or not. Make a contact link in <b>Direct chats</b> and send it to them; the
				first person to open it takes the other seat, so send it privately.
			</p>
		),
		books: (
			<p>
				Your own address book stays on this device. A wallet can also keep a shared address book, sealed for the wallet, so every member sees
				the same names when proposing a payment. Names are a convenience: each device still shows the full address it will pay.
			</p>
		),
	},
	security: {
		lock: (
			<p>
				A device lock seals every wallet on this device with a passkey or a passphrase. Without it, someone using this browser after you could
				open your share. Set it on <a href="#security">Security &amp; recovery</a>; a quick demo wallet stays unlocked until you do.
			</p>
		),
		backup: (
			<p>
				A backup file holds one wallet's share, sealed with a passphrase of its own; make one per wallet on the <a href="#security">Security &amp; recovery</a>{" "}
				page and keep the file and its passphrase in different places. Restore it only when the original device is gone: two live devices
				on one seat would collide. After a repair, make a new backup.
			</p>
		),
		repair: (
			<p>
				If you lose a device and the wallet needs fewer approvals than it has members, your teammates can rebuild your share. One of them makes a
				repair link for your seat; you open it on the new device, which shows a 12-digit code. You read it to your teammates, and once enough of
				them compare it and approve, your share is rebuilt exactly. The wallet, its address and everyone else's shares stay the same.
			</p>
		),
		"too-many": (
			<p>
				If fewer than <i>t</i> members still have their share and no backups exist, nobody can spend the money again, and nobody, including us,
				can get it back. While enough of you still can, move the money to a new wallet: <b>Members &amp; device → Change who is in this wallet</b>.
			</p>
		),
	},
	privacy: {
		table: (
			<>
				<p>
					Inside the pool, a payment shows up on Stellar as a proof and two sealed notes: nobody outside the two teams learns the amount or who
					was paid, and nobody learns who in the team approved, because the team signs as one.
				</p>
				<PrivacyTable />
			</>
		),
		who: (
			<dl className="facts">
				<dt>Stellar</dt>
				<dd>That the pool was used, when, and the public ends: money coming in and money cashed out to an account.</dd>
				<dt>Our relay</dt>
				<dd>Sealed, padded documents and their timing; never names, amounts, addresses or keys.</dd>
				<dt>Our relayer</dt>
				<dd>The proof and the sealed notes it submits, like everyone on Stellar.</dd>
				<dt>Your teammates</dt>
				<dd>Everything about the shared wallet, except your key share.</dd>
			</dl>
		),
		connection: (
			<p>
				Sealing hides what you say, not that you are online. Our relay, our relayer and the Stellar server the app reads from all see your IP
				address and when you connect. If where you connect from must stay private, open Conclave through Tor or a VPN you trust.
			</p>
		),
		crowd: (
			<p>
				A new pool has few users, so timing and matching amounts can hint at who paid whom. Privacy in a pool grows with the number of people
				using it.
			</p>
		),
	},
	questions: Object.fromEntries(
		QUESTIONS.map((sec) => [
			sec.id,
			sec.qa.map(([q, a]) => (
				<details key={q}>
					<summary>{q}</summary>
					<p>{a}</p>
				</details>
			)),
		]),
	),
	inside: {
		loop: (
			<ol className="loop">
				<li>A member proposes; the proposal is sealed and posted to the relay.</li>
				<li>Each member's device checks the payment against the pool's history and, if they approve, adds a FROST signature share.</li>
				<li>The proposer's device combines the shares and makes a Groth16 proof that includes the signature check.</li>
				<li>The relayer checks the request and submits it; the pool contract verifies the proof and pays.</li>
			</ol>
		),
		keys: (
			<p>
				The team's spending key is a FROST threshold key on the Baby Jubjub curve (the vendored frost-babyjubjub library). Members generate it
				together, so each device holds one share and the group key exists only as a public point. Signing takes two rounds over the relay; a
				member who stalls is replaced by another approver after 10 minutes.
			</p>
		),
		proof: (
			<p>
				Conclave adds a FROST signature check to the pool's circuit. The contract only ever sees one valid proof, so it never learns which members
				signed, or how many. The proof also binds the payment's external data (recipient, amounts, the pool and its token), so nobody can lift a
				proof and use it in another pool or for another payment.
			</p>
		),
		pool: (
			<p>
				The pool is Stellar Private Payments, by Nethermind: notes in a Merkle tree of {deployment.levels} levels, spent by revealing nullifiers
				and proving membership in zero knowledge. Each asset has its own pool on one shared verifier contract. A copy of each pool's history is
				kept by our server for fast reads; every device checks what it reads.
			</p>
		),
		servers: (
			<p>
				The relay stores sealed, signed documents in write-once slots: the first write wins, and per-seat slots end in a tag only that seat can
				make, so a member cannot block another's approval. The relayer pays fees and submits proofs; it cannot change a payment without breaking
				the proof. Neither can read what it carries.
			</p>
		),
		pq: (
			<p>
				Payment notes, relay documents and every key handover use hybrid X25519 + ML-KEM-1024 encryption and Ed25519 + ML-DSA-87 signatures, so
				what is stored today stays private if the classical algorithms fall. The proof itself (Groth16 on BN254, FROST on Baby Jubjub) is what
				Stellar can check today and is not post-quantum: a break of it would allow forged payments, not reading old ones.
			</p>
		),
	},
	trust: {
		roles: (
			<div className="table-wrap">
				<table className="ledger">
					<thead>
						<tr>
							<th>Key or role</th>
							<th>Held by</th>
							<th>Can</th>
							<th>Cannot</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<td>Key share</td>
							<td>Each member's device</td>
							<td>Add one signature share to a payment its member approved</td>
							<td>Spend alone, or learn the group key</td>
						</tr>
						<tr>
							<td>Any t shares</td>
							<td>Any t members together</td>
							<td>Spend the team's money</td>
							<td>Spend another team's money</td>
						</tr>
						<tr>
							<td>View key</td>
							<td>Every member (in the invite link)</td>
							<td>See the team's balance and history</td>
							<td>Spend</td>
						</tr>
						<tr>
							<td>Relayer</td>
							<td>Our server</td>
							<td>Pay fees and submit a proved payment</td>
							<td>Change a payment</td>
						</tr>
						<tr>
							<td>Relay</td>
							<td>Our server</td>
							<td>Delay, drop or replay sealed messages; see IPs and timing</td>
							<td>Read messages or forge a member's</td>
						</tr>
						<tr>
							<td>Pool admin</td>
							<td>A testnet account we hold</td>
							<td>Pause deposits, change the admin and ASP trees</td>
							<td>Spend anyone's notes, or skip the proof check</td>
						</tr>
						<tr>
							<td>Proving-key setup</td>
							<td>Us, on one machine</td>
							<td>
								<b>Forge proofs in our testnet pool</b>
							</td>
							<td>Anything on mainnet: we do not deploy there</td>
						</tr>
						<tr>
							<td>Stellar RPC provider</td>
							<td>The public testnet RPC</td>
							<td>See IPs and timing of reads</td>
							<td>Change what the pool enforces</td>
						</tr>
					</tbody>
				</table>
			</div>
		),
		compromise: (
			<ul>
				<li>
					<b>One member's device:</b> the attacker can watch the money and propose, but needs t − 1 more members to spend. Move the money to a new
					wallet without that seat.
				</li>
				<li>
					<b>t members collude:</b> they can spend. That is what the rule means.
				</li>
				<li>
					<b>The invite link leaks:</b> the team's privacy is lost to that person, not its money.
				</li>
				<li>
					<b>The host of this site:</b> could serve code that reads key shares. The page's security policy stops injected scripts, not the host
					itself; the build fingerprint lets you check (<Doc to="verify">check what you are running</Doc>).
				</li>
			</ul>
		),
		"not-defended": (
			<ul>
				<li>Testnet only and unaudited: our circuit change, the contracts, the signing library and the relay.</li>
				<li>The proving key comes from a ceremony whose contributions were all made on one machine.</li>
				<li>The proof is not post-quantum.</li>
				<li>Deposits and cash-outs are public; only payments inside the pool are hidden.</li>
				<li>The relay, the relayer and the RPC provider see IP addresses and timing.</li>
				<li>A small pool gives little cover.</li>
			</ul>
		),
	},
	verify: {
		build: (
			<p>
				This site reports its build as <BuildMark />, a fingerprint of the app's files. The site reports it about itself, so it proves nothing
				alone: build Conclave from its source on Linux and run <code>node scripts/check-site.mjs</code> with this site's address, which fetches every
				file, the circuit files included, and compares it with yours.
			</p>
		),
		contracts: (
			<dl className="facts">
				<dt>Verifier</dt>
				<dd>
					<Contract id={deployment.verifier} />
				</dd>
				{poolsOf(deployment).map((p) => (
					<div key={p.pool} className="fact-row">
						<dt>{p.asset} pool</dt>
						<dd>
							<Contract id={p.pool} /> <span className="muted">(token </span>
							<Contract id={p.token} />
							<span className="muted">)</span>
						</dd>
					</div>
				))}
				<dt>Network</dt>
				<dd>Stellar testnet</dd>
			</dl>
		),
		keys: (
			<>
				<p>
					The pool checks proofs against a verification key from a trusted-setup ceremony on the public Perpetual Powers of Tau. Both phase-2
					contributions came from one machine, so whoever controlled it could forge proofs in this testnet pool. The fingerprints:
				</p>
				<dl className="facts hashes">
					<dt>Verification key</dt>
					<dd className="mono">{deployment.verificationKeySha256}</dd>
					<dt>Proving key</dt>
					<dd className="mono">{deployment.provingKeySha256}</dd>
					<dt>Circuit</dt>
					<dd className="mono">{deployment.circuitWasmSha256}</dd>
				</dl>
			</>
		),
		source: (
			<p>
				Conclave's own code is MIT (the parts adapted from Stellar Private Payments stay Apache-2.0), shipped with GPL-3.0 proving code, so the whole is offered under GPL-3.0. Every library and font,
				with its licence, is listed in the <a href="/licenses/NOTICES.txt">notices</a>.
			</p>
		),
	},
};

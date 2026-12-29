# Threat model

Who is trusted with what, and what happens if each part is compromised. Testnet only; nothing here is audited.

## Keys and roles

| Key or role | Held by | Can | Cannot |
|---|---|---|---|
| Key share (one per member) | Each member's browser | Contribute one signature share to a payment the member approved | Spend alone, or learn the group key |
| Threshold of key shares | Any `t` members together | Spend the team's money | Spend another team's money |
| View key | Every member (it travels in the invite link, after `#`) | See the team's balance and history; derive nullifiers | Spend: every spend also needs the team signature |
| Pool admin | A separate testnet account we hold | Pause deposits, change the pool's admin and ASP trees, claim pool fees | Spend anyone's notes, or skip the proof check |
| Submitting account (relayer) | Our server, not any member | Pay the network fee and submit a proved payment | Change a payment: the proof and the team signature bind it |
| Proof-key setup (ceremony, both phase-2 contributions from one machine; `docs/CEREMONY.md`) | Us, on one machine | **Forge proofs and create money in our testnet pool** | Anything on mainnet: we do not deploy there |
| Stellar RPC provider | The public testnet RPC the browser reads from | See IP addresses and timing of every member's reads | Change what the pool contract enforces |
| Relay server | Us | Delay, drop or replay sealed messages; see IP addresses, timing and rough member count | Read messages, forge a member's message, or produce a signature share |

## If one of these is compromised

- **One member's device:** the attacker holds one share and the view key. They can watch the team's money and propose
  payments, but cannot spend without `t - 1` more members. The team should move the money to a new wallet without them.
- **`t` members collude:** they can spend. That is the threshold's meaning, not a bug.
- **The view key leaks (for example, a forwarded invite link):** the team's privacy is lost to that person, but not its
  money.
- **The relay server:** a denial of service, not theft. Devices rebuild and check every payment themselves.
- **The pool history mirror** (a stored copy of the pool's public events, because RPC forgets them after about 7
  days): untrusted. Each device rebuilds the tree from the copy and asks the pool whether that root is known, which
  covers every commitment; it asks the pool `is_spent` for each of its own unspent notes; and it ignores any encrypted
  note that does not rebuild to its on-chain commitment. A dishonest mirror can only withhold data (a denial of
  service), not make a device sign or show money it does not have.
- **The relayer:** sees each spend's public data (as everyone does on chain) and pays the fee. It cannot change a spend:
  the proof binds the recipient, amounts and encrypted notes. It can refuse to send (a denial of service) or report a
  wrong outcome. A false "failed" cannot lead to paying twice: the pool applies each nullifier once. A false
  "confirmed" is not believed: devices record a payment only when its own outputs appear on chain (tested).
- **The website code:** the largest risk of a browser wallet. A tampered page could steal key shares. Mitigations: no
  outside scripts, a strict content security policy and open code. The footer shows the build's fingerprint, and
  `scripts/check-site.mjs` compares a hosted site with a build made from this repo (on Linux), but only at the moment
  it runs: the page could change on the next visit. These reduce the risk; they do not remove it.
- **The proof-key setup:** whoever controls its randomness can forge proofs for this pool. The ceremony has run
  (`docs/CEREMONY.md`): phase 1 is the public Perpetual Powers of Tau (80 contributors), but both phase-2
  contributions came from the one builder's machine, so phase 2 rests on that machine. A real launch needs
  independent contributors, as Stellar Private Payments plans for theirs; `scripts/ceremony.mjs` takes more
  contributions (a new key, so a new verifier). The live testnet pool (deployed 2026-12-26) uses this key.
- **Upstream code** (Stellar Private Payments, frost-babyjubjub, noble-curves, circomlib): bugs there are our bugs too.
  None of it is audited in the versions we use, except earlier noble-curves releases.

## Hosted relayer key (`RELAYER_SECRET`)

The relayer account signs every pool transaction as fee payer and `sender`. It is not the pool admin and holds no
pool role. If its key leaks, an attacker can spend that account's test XLM (fees, and deposits waiting to enter
the pool); they cannot move pool money, because every spend needs a Groth16 proof carrying the team's FROST
signature, and the pool checks the proof, not the sender. The key lives only in the host's secret settings; the
server never logs or returns it. Abuse of an honest relayer (draining its fees with junk) is limited per visitor
per hour and overall per day, and deposits it pays for are capped at 500 units a day per pool (test XLM or test
USDC). A leaked key also spends the account's test USDC. Bodies are capped while
they are read (96 KB for any request, 32 KB for a payment); a larger declared size is refused before reading.

## Wrong proving key on the host

A proving key that does not match the deployed verifier would make every payment fail (pool error 7) with no harm
to funds. The server compares the key's sha256 with `deployments/testnet.json` at start and refuses to run otherwise.

## A member who goes quiet (stand-in rounds)

The signing set is the first `threshold` approvals. If a chosen member approves and then never signs, any member who
approved may open a new signing round after 10 minutes (`spend/<id>/round/<r>`, at most 5 rounds). The proposal and its
message do not change, so earlier approvals still stand; devices that approved commit again with fresh nonces, and the
first `threshold` of them sign. Nonces are kept per round and earlier rounds' nonces are deleted unused, so no nonce
signs twice (tested, guard-checked). A round counts only if the one before had its full signing set, read in relay
order, so every device agrees on the current round.

If the proposer's device disappears after the payment is fully signed, any member sends it after 10 minutes. The pool
applies a spend once, so two senders cannot pay twice.

What a hostile member can do with this: open a new round every 10 minutes and stall a payment (at most 5 rounds, then
it waits for expiry). They cannot change what is paid or sign alone.

## The attacks Conclave must stop (the plan's ten, plus one found later)

Each has a block in `test/attacks.test.ts` with the same number; the ones that reach the pool are also run against
the real testnet pool by `pnpm live:attacks` (results in `deployments/testnet-runs.jsonl`).

| # | Attack | Stopped by | Live pool error |
|---|---|---|---|
| 1 | One member alone, or signature pieces from two wallets | FROST threshold signature checked inside the proof | 7 (forged proof) |
| 2 | Someone with only the viewing key tries to spend | The spend needs the group signature, not the view key | 7 |
| 3 | Recipient or amount changed after approval | Every such field is in the signed message and the proof | 10, 6 |
| 4 | The server swaps the recipient or a note | Devices rebuild and check every proposal; the proof binds the notes | 10 |
| 5 | A signature from one payment reused on another | The message covers nullifiers, outputs and expiry | 7 |
| 6 | The same money spent twice | Nullifiers, checked on chain | 9 |
| 7 | More money out than in | Amounts balance inside the circuit; the pool checks the public amount | 6 |
| 8 | Two tabs sign at once | One-tab lock; nonces whose commitment is not the one in the slot are dropped (a device's own timed-out write is recognised, not dropped) | — |
| 9 | A broken signature piece | Each share is verified; the sender is named, nothing is sent | — |
| 10 | A swapped member code during setup | Members compare codes; "none of these" stops setup on that device, and its signed stop note stops every other member's too | — |
| 11 | A member pre-writes other members' relay slots | Slot names carry a tag only the owner can compute; a false "sent" is checked against the pool | `test/attacks.test.ts` 11 |

An approval also expires (pool error 26 after its last ledger).

**Paying into the wrong pool.** With an XLM and a USDC pool, a private payment's note lands in the payer's pool. An
address for the other asset would leave the note where the recipient's wallet never looks. The address carries its
asset, and every member's device refuses such a payment in its own check, before signing (`test/approval.test.ts`).
The pool and token are also in the hash each proof commits to, so a proof made for one pool fails in the other.

## Cryptography and the post-quantum move (2026-12-26)

As reported in December 2026: the NSA advised an immediate move to post-quantum cryptography (2026-12-02), and
Anthropic and OpenAI said their models had found weaknesses in some widely used cryptography, without naming it
([joint statement](https://www.anthropic.com/news/joint-statement-cryptography)). We could not read the advisory
itself (nsa.gov refused automated reads); coverage of it says it flags elliptic curves other than P-384 and P-521,
EdDSA and pairing-based cryptography ([Breaking Defense](https://breakingdefense.com/2026/12/nsa-urges-immediate-shift-to-post-quantum-encryption-for-national-security-systems/),
[Symbolic Software](https://symbolic.software/blog/2026-12-02-post-quantum-transition/)). Nothing public says any of
these is broken in practice, and the design below does not depend on the news being right. Conclave's answer: everything we control off the chain, and the payment notes on it, is now **hybrid**
(a classical algorithm and a NIST post-quantum one, both needed), at the levels NSA's CNSA 2.0 sets.

| What | Used for | Now |
|---|---|---|
| Key exchange | sealed boxes to one seat (key-share and view-key handover, repair), payment notes stored on the chain, receive addresses | X25519 + ML-KEM-1024, combined X-Wing style (`src/core/pq.ts`) |
| Signatures | every relay document (proposals, approvals, chats, seat claims, repair) | Ed25519 + ML-DSA-87; both must verify |
| Symmetric | document and note encryption, device lock, backups, key derivation | XChaCha20-Poly1305, Argon2id, HKDF-SHA256, SHA-3: not affected by the advisory |
| Hashes in the proof | note commitments, nullifiers, the pool's tree | Poseidon: hash-based, not affected |
| Zero-knowledge proof | the pool checks one Groth16 proof (BN254) per payment | **not post-quantum** (see below) |
| Group signature | FROST on Baby Jubjub, checked inside the proof | **not post-quantum** |
| Stellar accounts | deposits, cash-outs, the relayer, contract admin | Ed25519, part of Stellar itself; not ours to change |

What this means if the classical algorithms fall:

- **Privacy holds.** Notes on the chain and documents on the relay need ML-KEM broken too. Groth16 proofs are perfectly
  zero-knowledge, so they reveal nothing even to an attacker who can break pairings.
- **Theft is possible, but only with a working attack at the time.** Whoever can break BN254 pairings or the Baby
  Jubjub curve could forge a proof or an approval and spend the pool. That is true of every Groth16 pool on any chain
  today. Stellar's contracts can check pairing proofs (BN254, BLS12-381) but offer no post-quantum proof system, so
  this cannot move until one exists.
- **Stellar accounts** fall with Ed25519 for everyone on Stellar, Conclave or not.

Costs: a payment note grows from 112 to 1680 bytes on the chain (well inside Stellar's 16 KB event limit per
transaction; about 0.001 XLM more in fees on testnet), a receive address is about 2.1 KB (its QR code uses low error
correction), and relay documents carry a 4.7 KB signature (stored as base64). Addresses and documents from
before this change (`conclave1.…`) are refused rather than read.

## Not defended (be explicit)

- **A quantum or new classical attack on BN254 pairings, Baby Jubjub or Ed25519, at the time it happens.** Proofs and
  approvals could be forged and Stellar accounts taken; see "Cryptography and the post-quantum move" above. Privacy of
  notes and relay documents does not depend on these (hybrid ML-KEM).
- **A tampered website.** Whoever controls the host, the build or a visitor's browser extensions can serve code that
  reads key shares from localStorage. The CSP stops injected and outside scripts, not a malicious host.
  The same goes for the browser code's own dependencies: React, Next.js and qrcode-generator (pinned, past the release-age wait set in `pnpm-workspace.yaml`) ship in
  the page that holds key shares, and Next.js's inline bootstrap scripts run because their hashes are recorded at
  build time. A compromised dependency or build machine gets the same reach as a malicious host.
  The fonts (Fontsource packages, OFL-1.1) are bundled and served from the same host; the CSP allows styles and
  fonts from this origin only.
- **Forged proofs by whoever ran the proving-key setup** (us). Phase 2 of the ceremony had contributions from one machine
  only, so the pool's money is only as safe as that machine's discarded randomness was, until independent people
  contribute.
- **Team messages and direct chats.** Sealed from the relay, not from members: anyone with the wallet secret reads the
  team room, and a direct chat's link gives its seats to whoever opens it first. A lost device keeps its old key and
  can still post in the team room, shown with a warning.
- **Metadata.** The relay, the relayer and the Stellar RPC provider the page reads from see IP addresses and timing;
  the chain shows when payments happen and how many inputs and outputs they have. Few users means little cover. The
  app's privacy page says so and suggests Tor or a trusted VPN for anyone whose location must stay private.
- **Denial of service.** The relay can withhold documents, the relayer can refuse to send, the history copy can be
  withheld, and anyone can spend the relayer's test XLM within the limits: up to 500 XLM of deposits a day (which they can then
  cash out to themselves) plus the fees of up to 400 transactions (9 to ~160 XLM each).
- **Members who collude** (`t` of them) or who leak their device.
- **Key shares in an unlocked tab.** The device lock seals them at rest; while a tab is unlocked, script in the page
  can read them. A demo wallet on a device without a lock stays unencrypted. See docs/LIMITATIONS.md.
- **A social-engineered repair.** Approving a repair request without comparing its code with the person hands that
  seat's share to whoever asked. It takes `t` approvers to be fooled, and it yields one seat, not the threshold,
  unless repeated for enough seats.
- **A stolen device after repair.** Repair retires the old device's signing key for the relay, but its share still
  works for signing if it reaches a payment's signing round through other means. Moving the money to a new wallet is
  the only full fix.
- **Calling a payment off is not enforced on chain.** A relay that withholds cancel documents, or members who ignore
  them, can still send a fully signed payment before it expires. A cancel stops honest devices only.
- **Misleading notes.** A member can propose a payment with a note that says something else; every device shows the
  payment's own checked words next to the note, but the inbox shows the proposer's claims before any check.
- **Lost key shares.** Repair needs `t` members other than the lost one. If more than `n - t` members lose their
  devices at once and have no backup files, the money cannot be spent.

## Known weaknesses worth attacking first

- **Relay slots (fixed 2026-12-23).** The relay cannot read sealed documents, so it cannot tell whose slot is whose
  and keeps the first write. Every per-seat document now ends in a tag derived from the writer's own key share
  (`spend/<id>/commit/<seat>/<tag>`), which other members cannot predict, so they cannot pre-write it; two tabs of one
  seat still collide. Readers require the signer to be the seat in the path and take the first document per seat.
  Attack test 11 squats every name a member can predict and the payment still goes through; it fails without the tags.
- **Cancel and attempt records (added 2026-12-23).** A cancel counts from the proposer or `threshold` members; it is
  ignored once any proposer or approver recorded a send attempt, and devices then check the pool before showing
  anything as called off (`test/cancel-memo.test.ts` covers an unknown submit answer and a cancel during proving).
  A hostile approver can write an attempt to block a cancel: a stall until expiry, no loss.
- **A member can still lie in their own slot.** A false `sent` no longer stops anyone: a device believes "sent" only
  when the proposal's own output is on the pool (a payment that pays nothing back to the team cannot be checked this
  way). A `refused` from the proposer or an approver is believed, so a hostile approver can still end a proposal
  early (stall only; a new one can be made).

Ranked by what we would try first as an attacker.

1. **Key shares in the page.** Sealed at rest by the device lock, but one XSS bug or a hostile extension in enough
   members' unlocked tabs gives the threshold.
   Look for any path from relay data or URL fragments into HTML. The app renders text through React's JSX escaping;
   `pnpm guardrails` fails on `dangerouslySetInnerHTML`, `innerHTML`/`outerHTML` assignment and `insertAdjacentHTML`
   in app code, and on React inline styles (the CSP allows styles from files only).
2. **The circuit's spend message.** If any field that changes where money goes were left out of the FROST message,
   a relay or relayer could redirect an approved spend. Check `msg` in `circuits/src/groupTransaction.circom` against
   every public input; `test/attacks.test.ts` #3/#4 and `pnpm live:attacks` cover the ones we know.
3. **Setup (DKG) with an active relay.** The relay sees all setup traffic (sealed). A substituted member key is caught
   only if members compare the codes honestly; the auto-confirm in Play alone skips that by design.
4. **Relayer budget exhaustion.** Many visitors, or one with many IP addresses, can spend its test XLM within the limits.
   Calling the backend's own address directly, to pick the address it sees, is refused without the site's secret header
   (`PROXY_SECRET`, added by the Vercel routes). Anyone who learns that secret, or a backend run without it, reopens it.
5. **The history copy's completeness.** Devices verify roots and spent status, but a copy that withholds the newest
   events delays a wallet from seeing money it received.

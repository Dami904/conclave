<div align="center">

<img src="web/public/icon.svg" alt="Conclave" width="120" />

# Conclave

**Shared money, private decisions. A team wallet on Stellar.**

Enough members must approve every payment, and outsiders never learn the balance, who was paid, or who approved.

[![CI](https://github.com/Dami904/conclave/actions/workflows/ci.yml/badge.svg)](https://github.com/Dami904/conclave/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-passing-22C55E?style=flat)](#tested-not-claimed)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Live](https://img.shields.io/badge/live-conclave--wallet.vercel.app-22C55E?style=flat)](https://conclave-wallet.vercel.app)
[![Stellar testnet](https://img.shields.io/badge/Stellar%20testnet-pool%20live-5b3df5?style=flat)](https://stellar.expert/explorer/testnet/contract/CDS6IEXQY3UTTNAM4NWKXBIU3XW5PKRUPBRQST5RZDGZWHOPVHOP3DYU)
[![Groth16 + FROST](https://img.shields.io/badge/Groth16-FROST%20inside%20the%20proof-16123a?style=flat)](#the-lines-that-hold-the-line)
[![Demo video](https://img.shields.io/badge/demo-2%3A23%20on%20YouTube-FF0000?style=flat&logo=youtube&logoColor=white)](https://youtu.be/VTDpgb2q8js)

**[Demo](#demo)** · **[How to run](#how-to-run)** · **[Judge it quickly](#judge-it-quickly)** · **[Proven on Stellar testnet](#proven-on-stellar-testnet)** · **[The core proof](#the-core-proof)** · **[What happens when](#what-happens-when)** · **[Limitations](#limitations)**

</div>

---

**A team wallet shouldn't make you choose between "one person holds the key" and "everyone sees everything".**
Conclave lets `t` of `n` members approve each payment from their own devices, and no device ever holds the whole key.
The chain checks that enough members agreed without learning which ones.

Each member's device holds one share of a FROST key. A payment leaves the private pool only with a Groth16 proof,
and the team's group signature is checked inside that proof. So the chain sees one valid proof per payment: no
signers, no amounts, no recipient. It is built on Nethermind's Stellar Private Payments pool and frost-babyjubjub.

**Status:**
- **Deployed.** The pool, verifier and membership trees are on Stellar testnet: XLM and USDC pools, deployed
  2026-12-26, with a proving key from a ceremony on the public Perpetual Powers of Tau ([`docs/CEREMONY.md`](docs/CEREMONY.md)).
- **Payments have gone through.** Real deposits and private payments have run through both pools, and a cash-out
  through the XLM pool, from scripts and from the browser against the production build.
- **Attacks are refused.** Tampered spends sent to the real pool are refused with the contract's own errors.

> **Testnet only. Not audited.** Key shares are sealed on each device by a passkey or passphrase, and the page can
> read them while it is unlocked.

## Demo

<a href="https://youtu.be/VTDpgb2q8js"><img src="https://img.youtube.com/vi/VTDpgb2q8js/maxresdefault.jpg" alt="Conclave demo video (2:23)" width="720" /></a>

| | |
|---|---|
| [0:00](https://youtu.be/VTDpgb2q8js?t=0) | Two of three, live on testnet |
| [0:34](https://youtu.be/VTDpgb2q8js?t=34) | Setting up a team, and a code that doesn't match |
| [0:48](https://youtu.be/VTDpgb2q8js?t=48) | Proposing, checking and sealing a payment |
| [0:56](https://youtu.be/VTDpgb2q8js?t=56) | The proof and the send |
| [1:04](https://youtu.be/VTDpgb2q8js?t=64) | What the explorer shows, and what the team sees |
| [1:16](https://youtu.be/VTDpgb2q8js?t=76) | The hard part: FROST inside the proof |
| [1:41](https://youtu.be/VTDpgb2q8js?t=101) | Repair, batches, payment links, changing members |
| [2:06](https://youtu.be/VTDpgb2q8js?t=126) | Tested, not claimed |

Every phone and explorer screen in the video is a recording of the real app (this repo's build) on Stellar testnet, not a mock-up. The
three members ran in three separate browsers against the live backend. Watch for the **46 seconds** from the
second seal to sent at 0:56, and for the explorer at 1:04: it shows
[the rent payment](https://stellar.expert/explorer/testnet/tx/06db210a44d05f5a00f61d4a72826347eee0ff1f696f30e8483bfd06fd3ec495)
with a public amount of 0, the relayer as the only signer, and no recipient.

## The problem

A team that holds money together on a public chain has two bad options. With one shared key, whoever holds it can
empty the wallet, and losing it loses everything. With a standard multisig the money is safe, but every salary,
supplier and approver is on the public ledger for good: competitors read your payroll, and anyone can see who signs
for the team. Conclave keeps the safety of "any `t` of `n` must agree" and leaves the ledger nothing to read.

## Who it's for

Any group that holds money together and shouldn't have to publish every payment to do it:
- **Startups and small companies** paying salaries and suppliers without showing them to competitors.
- **Families** pooling money across borders, where any two can approve.
- **Newsrooms** paying sources who must stay unseen.
- **Aid groups and NGOs** working where being seen paying someone is dangerous.
- **DAOs and project teams** that want a threshold treasury without a public list of approvers.

## Judge it quickly

**Live site: [conclave-wallet.vercel.app](https://conclave-wallet.vercel.app)** (Stellar testnet). The page is
served by Vercel, and its backend (relay, relayer, pool history, proving key) runs on Railway behind the same address.
Use **Try it alone** on the home page: it seats three members in one browser, so you can run the whole
flow (setup, propose, two approvals, proof, payment) on your own. The wallet's four-step guide ticks a step only once
its transaction has really been sent, and links it on stellar.expert.

| | |
|---|---|
| **719** | tests passing: 460 TypeScript (unit, protocol and real Groth16 proofs) and 259 Rust (the contracts), plus 4 browser tests |
| **11** | attacks tested off-chain in 16 tests, each refused ([the core proof](#the-core-proof)) |
| **5 of 5** | tampered spends refused by the real testnet pool |
| **0** | devices that ever hold the whole key |

The fastest checks are the transactions below and the captured test run in [the core proof](#the-core-proof). To run
the tests yourself (no account, key or funds; allow about 15 minutes on a fresh machine, mostly installing circom,
compiling the circuits and making real proofs):

```bash
pnpm install
cargo install --locked --git https://github.com/iden3/circom --tag v2.2.3 circom   # once
pnpm circuits:build && pnpm circuits:keys:dev    # a throwaway proving key made on your machine
pnpm test                                        # offline: no network, no secrets
```

| Claim | Check | Expected |
|---|---|---|
| One member alone can't spend, and shares from two wallets don't combine | `pnpm test test/attacks.test.ts` | attack 1 passes: no valid signature |
| A changed recipient or amount breaks the approval | same | attack 3: the signed message no longer matches |
| The relay can't edit or move what it stores | same | attack 4: every device rejects the document (`invalid tag`) |
| The same money can't be spent twice, or created | same | attacks 6 and 7 |
| The proof really carries the team's signature | `pnpm test test/proof.test.ts` | a 2-of-3 payment's proof verifies; a changed public input does not |
| The real pool refuses tampered spends | `pnpm live:attacks` (testnet, simulation) | `WrongExtHash`, `WrongExtAmount`, `InvalidProof`, `SpendExpired`, `AlreadySpentNullifier` |
| The site serves the code in this repo | build on Linux (see the fingerprint notes in `docs/LIMITATIONS.md`), then `node scripts/check-site.mjs <site>` | `0 differ` |

---

## Contents

- [The problem](#the-problem)
- [Who it's for](#who-its-for)
- [Proven on Stellar testnet](#proven-on-stellar-testnet)
- [Stellar tools in use](#stellar-tools-in-use)
- [The core proof](#the-core-proof)
- [How the pieces fit together](#how-the-pieces-fit-together)
- [Architecture](#architecture)
- [What happens when](#what-happens-when)
- [The lines that hold the line](#the-lines-that-hold-the-line)
- [Tested, not claimed](#tested-not-claimed)
- [Engineering decisions](#engineering-decisions)
- [What's scripted vs. real](#whats-scripted-vs-real)
- [Live product surface](#live-product-surface)
- [Deployed](#deployed)
- [Limitations](#limitations)
- [Tech stack](#tech-stack)
- [Project layout](#project-layout)
- [How to run](#how-to-run)
- [Commands that touch the network](#commands-that-touch-the-network)
- [Docs](#docs)
- [What's next](#whats-next)
- [How it was built](#how-it-was-built)
- [License](#license)

---

## Proven on Stellar testnet

Each row is a real testnet transaction you can open. A pool call carries a proof, commitments and nullifiers, and
nothing in it names the members or who approved. Deposits and cash-outs show their amount and account; payments
inside the pool hide both.

| What happened | Transaction |
|---|---|
| **Browser, "Try it alone", production build:** added 5 XLM with two approvals | [`b248c85d…3f08c4f25`](https://stellar.expert/explorer/testnet/tx/b248c85d2f40e7f88b2488a8e6e82117deb58cd15a0b28db8656c9b3f08c4f25) |
| **Browser:** cashed out 1 XLM to a Stellar account | [`7205f598…3016fac6d`](https://stellar.expert/explorer/testnet/tx/7205f59884526aea05769e2c863abe35f0fd95fdbaf03fe274b989f3016fac6d) |
| **XLM pool with the ceremony key** (`pnpm live:first-payment`): deposit | [`c3170c0f…f7ffc5a44`](https://stellar.expert/explorer/testnet/tx/c3170c0f856f07d3b3e4d80b8b4b537acfa4c32507bf21b53c3ce79f7ffc5a44) |
| **XLM pool:** a private payment between two wallets. Each new note is 1,680 bytes, a hybrid X25519 + ML-KEM-1024 box. | [`5bc72e19…99844ed2e`](https://stellar.expert/explorer/testnet/tx/5bc72e1956c32c57ae9874b3b31d54d7ec4bd845519239a477aa80899844ed2e) |
| **USDC pool** (Circle's testnet USDC, `pnpm live:first-payment:usdc`): deposited 10 USDC | [`459fb06e…42b546721`](https://stellar.expert/explorer/testnet/tx/459fb06e334aa9c8ebe695ce2fe08917af23e780f51da6655c93d5442b546721) |
| **USDC pool:** a private payment of 4 USDC | [`00711062…a0fb3d0c`](https://stellar.expert/explorer/testnet/tx/00711062c09ffa1a242eda82c346294956e5b08c9cdcc67a5a5f9409a0fb3d0c) |
| **Browser, USDC:** added 1 USDC with two approvals | [`c8ec462d…7ebdce597`](https://stellar.expert/explorer/testnet/tx/c8ec462da75fd5ab9c5c0a84c6faed35f42fab2c5edc90a5922b0ec7ebdce597) |

After the USDC deposit, the token contract reported the pool holding exactly the 10 USDC deposited. Earlier scripted
runs are listed in [`deployments/testnet-runs.jsonl`](deployments/testnet-runs.jsonl).

**Tampered spends against the real pool.** `pnpm live:attacks` builds each spend, then has the real pool simulate
it. The results recorded in [`PROGRESS.md`](PROGRESS.md):

| Spend | The pool's answer |
|---|---|
| control (a valid spend) | accepted |
| note swapped (a cheating relayer stealing the payment) | `WrongExtHash` (10) |
| public amount raised | `WrongExtAmount` (6) |
| forged proof | `InvalidProof` (7) |
| expired approval | `SpendExpired` (26) |
| the same spend again | `AlreadySpentNullifier` (9) |

---

## Stellar tools in use

Each piece does real work. None is decorative.

| Piece | What Conclave uses it for | Code |
|---|---|---|
| **Soroban contracts** | The pool (notes, nullifiers, a Merkle tree of commitments, expiry by ledger), the Groth16 verifier, and the membership trees, one pool for XLM and one for USDC | [`contracts/`](contracts) |
| **Stellar Private Payments** (Nethermind) | The pool circuits and contracts Conclave builds on, vendored at a pinned commit; our changes are listed | [`contracts/CONCLAVE_CHANGES.md`](contracts/CONCLAVE_CHANGES.md), [`circuits/vendor/spp`](circuits/vendor/spp) |
| **Stellar RPC** | Contract simulation for the pool's reads (`is_known_root`, `is_spent`) and `getEvents` for the pool's history | [`src/core/poolReader.ts`](src/core/poolReader.ts), [`src/core/history.ts`](src/core/history.ts) |
| **@stellar/stellar-sdk** | Building and submitting the relayer's `transact` calls, restoring archived pool entries before a payment, reading the pool | [`src/relayer/sdkGateway.ts`](src/relayer/sdkGateway.ts) |
| **Stellar CLI** | Deploying the contracts, the live attack runs, and the dev relayer's identity | [`scripts/deploy-testnet.sh`](scripts/deploy-testnet.sh), [`src/relayer/cliSigner.ts`](src/relayer/cliSigner.ts) |
| **Contract rent (TTL)** | The server watches the pool's and verifier's expiry (`/health`); a script extends it | [`src/server/lifetime.ts`](src/server/lifetime.ts), [`scripts/keep-alive.sh`](scripts/keep-alive.sh) |
| **Friendbot and Circle's testnet USDC** | Test money for deposits into the XLM and USDC pools | [`src/core/assets.ts`](src/core/assets.ts) |
| **stellar.expert** | Every sent payment in the app links to its transaction on the explorer | [`web/components/Wallet.tsx`](web/components/Wallet.tsx) |

**Not used:** wallet extensions (Freighter and others), smart-wallet passkeys, SEP anchors and mainnet. Members
never need a Stellar account: the relayer submits and pays the fee, so the chain never links a member to a payment.

## The core proof

> Can anyone move a team's money without enough members, or change a payment after they approved it?

The 11 attacks Conclave must stop, in 16 tests, run offline against the real circuit's constraints (captured 27 Dec 2026, verbatim;
two debug logs from the relay tests trimmed):

```text
$ pnpm vitest run test/attacks.test.ts --reporter=verbose
 ✓ test/attacks.test.ts > 1. one member alone, or pieces from two wallets: no valid payment > one member cannot make a signature at all
 ✓ test/attacks.test.ts > 1. one member alone, or pieces from two wallets: no valid payment > a share from this wallet plus a share from another wallet does not make this wallet's signature
 ✓ test/attacks.test.ts > 2. someone with only the viewing key tries to spend: refused > a made-up signature with the right view key is refused
 ✓ test/attacks.test.ts > 3. recipient or amount changed after approval: the proof fails > changing the recipient or the amount breaks the signed message
 ✓ test/attacks.test.ts > 4. the server swaps the recipient: devices refuse > a relay that changes a stored proposal: every device rejects the document
 ✓ test/attacks.test.ts > 4. the server swaps the recipient: devices refuse > a relay that moves a sealed document to another path: rejected
 ✓ test/attacks.test.ts > 4. the server swaps the recipient: devices refuse > a relayer that swaps a payment's encrypted note (to steal it) is refused before sending
 ✓ test/attacks.test.ts > 5. a signature from one payment reused on another: refused > the signature only fits the payment it was made for
 ✓ test/attacks.test.ts > 6. the same money spent twice: refused > the same note twice in one payment is refused by the circuit
 ✓ test/attacks.test.ts > 6. the same money spent twice: refused > a spent note cannot be proposed again: approvers refuse it
 ✓ test/attacks.test.ts > 7. more money coming out than went in: refused > creating money or withdrawing more than the note holds is refused, even with a valid signature
 ✓ test/attacks.test.ts > 8. two tabs sign at once: only one can > one seat approving from two places: one commit wins, the other's nonces are dropped and never sign
 ✓ test/attacks.test.ts > 8. two tabs sign at once: only one can > nonces whose commitment is not the one on the relay never sign
 ✓ test/attacks.test.ts > 9. a broken signature piece: the sender is named and nothing is sent > a share that does not verify names its seat, and no transaction is submitted
 ✓ test/attacks.test.ts > 10. a swapped member code during setup: 'none of these' stops it > choosing none of the codes stops setup before any secret share is sent
 ✓ test/attacks.test.ts > 11. a member squats other members' relay slots: they still approve > pre-writing every slot name a member can predict does not block the others
 Test Files  1 passed (1)
      Tests  16 passed (16)
```

How to read it:

1. **Attacks 1 and 2: the key is never whole.** One share makes no signature, shares from two wallets don't
   combine, and the viewing key (which every member has, to find notes) can't spend.
2. **Attacks 3 and 5: approval is bound to one exact payment.** The team signs a hash of every nullifier, every
   output, the amount, the recipient and the expiry. Change any of them, or reuse the signature on another payment,
   and the circuit's signature check fails.
3. **Attack 4: the server is not trusted.** Every document on the relay is sealed for the wallet and signed by a
   member, so an edited or moved document is rejected on every device. The relayer can't swap the encrypted note,
   because the note is inside the signed hash.
4. **Attacks 6 and 7: money is conserved.** Nullifiers stop double spending, and the circuit refuses a payment that
   takes out more than went in, even with a valid signature.
5. **Attacks 8 to 11: coordination can't be abused.** A seat signing from two tabs, a bad signature piece, a
   swapped setup code, or a member pre-claiming others' relay slots: each is caught, and the honest members still
   finish.

In these tests the pool is faked, but it computes the real circuit's witness for every spend, so every constraint
(the signature check included) must hold. Real proofs are made and verified in `test/proof.test.ts`.

---

## How the pieces fit together

Each piece does one job. **The pool** is the vault and the rulebook, **each member's device** is a keyholder,
**the relay** is a locked mailbox, and **the relayer** is the courier who pays the fee.

**The pool (Soroban contracts, Stellar testnet) holds the money and enforces the rules.** It is adapted from
Nethermind's Stellar Private Payments:
- **Notes, not balances:** money in the pool is a set of hidden notes (commitments in a Merkle tree). Spending a note
  publishes its nullifier, so it can't be spent twice.
- **A proof per payment:** every spend carries a Groth16 proof, checked by the verifier contract. Conclave's circuit
  adds one rule to the upstream one: the team's FROST signature over this exact payment must verify inside the proof.
- **Expiry by chain time:** the pool refuses a spend after its expiry ledger.
- **One pool per asset:** XLM and USDC each have a pool on the same verifier.

**Each member's device holds one key share and checks everything itself.** Before signing, a device rebuilds the
payment from its own copy of the pool's history and checks it in plain words: how much, to whom, what stays. Then it
adds its signature share. The proposer's device makes the proof in the browser (about a minute).

**The relay is a blind, write-once mailbox.** Members exchange setup and approval documents through it. Every
document is sealed (hybrid X25519 + ML-KEM-1024) and signed (Ed25519 + ML-DSA-87), and the first write to a slot
wins. The relay can't read, edit or move anything.

**The relayer submits and pays the fee.** It gets a finished proof and submits it. It can't change the payment
without breaking the proof, and it is rate-limited and capped per day.

**One payment, end to end:**
1. A member **proposes** a payment, with a note only members can read. It goes to the **relay**, sealed.
2. Each approving member's **device** rebuilds the payment from the **pool**'s history, checks it, and posts a
   signing commitment.
3. Once enough members have approved, the chosen signers each add a **signature share**. If one goes quiet for 10
   minutes, another member steps in.
4. The proposer's device combines the shares into one FROST signature and **makes the proof** in the browser.
5. The **relayer** submits it, the **pool** verifies the proof and pays, and every member sees "Payment sent".

## Architecture

```mermaid
flowchart TD
  subgraph Devices["Each member's browser"]
    UI["App (Next.js, static)"] --> Core["Core: setup, approval, proposals, repair"]
    Core --> Prover["Prover worker (snarkjs)"]
  end
  subgraph Server["Conclave server (one Node process)"]
    Relay["Relay: write-once slots, sealed documents"]
    Relayer["Relayer: checks, then submits"]
    Mirror["Pool history copy"]
  end
  subgraph Chain["Stellar testnet"]
    Pool["Pool contracts (XLM, USDC)"] --> Verifier["Groth16 verifier"]
  end
  Core <-->|"sealed, signed documents"| Relay
  Prover -->|"proof and public inputs"| Relayer
  Relayer -->|"transact"| Pool
  Mirror -->|"reads events"| Pool
  Core -->|"reads"| Mirror
```

The app can also be served from Vercel, which forwards the server's paths to it, so the browser still talks to one
address ([`docs/DEPLOY.md`](docs/DEPLOY.md)).

| Path | Role |
|---|---|
| [`circuits/src`](circuits/src) | The pool circuit, with the FROST signature check added (`groupTransaction.circom`). |
| [`contracts/`](contracts) | Stellar Private Payments' contracts (vendored; changes in `CONCLAVE_CHANGES.md`). |
| [`packages/frost-bjj`](packages/frost-bjj) | frost-babyjubjub (vendored, MIT): FROST on Baby Jubjub, and the in-circuit Schnorr check. |
| [`src/core/setup.ts`](src/core/setup.ts), [`setupSession.ts`](src/core/setupSession.ts) | Wallet setup: seats, distributed key generation, the code check. |
| [`src/core/approval.ts`](src/core/approval.ts) | FROST signing over the relay, stand-in rounds, calling a payment off. |
| [`src/core/proposal.ts`](src/core/proposal.ts), [`walletRunner.ts`](src/core/walletRunner.ts) | Building and checking payments; each device's loop. |
| [`src/core/repair.ts`](src/core/repair.ts), [`repairFlow.ts`](src/core/repairFlow.ts) | Rebuilding a lost share with teammates (Laing–Stinson repair). |
| [`src/core/pq.ts`](src/core/pq.ts), [`box.ts`](src/core/box.ts) | Hybrid post-quantum sealing and signatures. |
| [`src/relay`](src/relay), [`src/relayer`](src/relayer), [`src/server`](src/server) | The relay, the relayer, and the server that runs them. |
| [`web/`](web) | The app: landing page, wallets, approvals, chat, payment requests, docs. |

---

## What happens when

A payment, in order:

1. A member **proposes** it: a payment, a note, and how long it stays open (1, 6 or 24 hours).
2. Each approving member's device **checks it** against the pool's own history and posts a signing commitment.
3. The chosen signers **sign**; the proposer's device **makes the proof**.
4. The relayer **submits**; the pool **verifies and pays**.

| Situation | Outcome | Test |
|---|---|---|
| A chosen signer never signs | another member replaces them, with fresh nonces | `a chosen signer who never signs is replaced by the third member, with fresh nonces` |
| The proposer calls it off | nobody signs or sends it, and a new one can start | `the proposer calls it off: nobody signs or sends it, and a new one can start` |
| One other member tries to call it off | refused; it takes as many members as it takes to spend | `one other member cannot call it off; as many members as it takes to spend can` |
| A send has no clear answer (a timeout) | the payment can't be called off and stays open until it expires; a cancel never hides that it landed | `a send with no clear answer cannot be called off, and a cancel never hides that it landed` |
| A proposal has expired | every approver refuses it, and so does the pool | `an expired proposal` |
| A payment to an address for the other asset | every approver refuses it (its note would land in a pool the recipient never reads) | `every approver refuses to pay an address that is for another asset …` |
| A member loses their device | two members approve, and the new device gets the exact share back; the old device's later documents are refused | `two members approve, and the new device gets seat 3's exact share and wallet` |
| A repair with too few approvals | nothing changes | `a request with too few approvals changes nothing` |
| A visitor floods the relayer | spends are limited per visitor per hour and overall per day | `limits spends per visitor per hour and overall per day, as a retry-later answer` |

## The lines that hold the line

The circuit, not the server, decides whether the team approved this exact payment
([`circuits/src/groupTransaction.circom`](circuits/src/groupTransaction.circom)):

```circom
// 2. The team signed exactly this transaction.
component message = SpendMessage(nIns, nOuts);
message.publicAmount <== publicAmount;
message.extDataHash <== extDataHash;
message.expiry <== expiry;
for (var i = 0; i < nIns; i++) {
    message.inputNullifier[i] <== inputNullifier[i];
}
for (var i = 0; i < nOuts; i++) {
    message.outputCommitment[i] <== outputCommitment[i];
}

component signature = SchnorrVerify();
signature.enabled <== 1;
signature.msg <== message.out;
signature.pubkey[0] <== groupKey[0];
signature.pubkey[1] <== groupKey[1];
signature.s <== sigS;
signature.e <== sigE;
```

- **The signed message binds everything the payment does:** every nullifier, every output, the amount, the external
  data hash (recipient and encrypted notes) and the expiry. Change one and the proof can't be made.
- **The check is always on** (`enabled <== 1`), so there is no input that skips it.
- **A note's owner is `H(groupKey, viewKey)`.** The view key finds notes but can't spend: spending needs the group
  key's signature, whose secret is split between members and never assembled.

---

## Tested, not claimed

**719 tests pass**: 460 TypeScript (`pnpm test`, offline, no secrets) and 259 Rust (`pnpm contracts:test`), plus
4 browser tests (`pnpm e2e`). CI runs all of them on every push.

| Proof | Test |
|---|---|
| The 11 attacks in the threat model are refused | 16 tests in [`attacks.test.ts`](test/attacks.test.ts) ([the core proof](#the-core-proof)) |
| A real Groth16 proof carries the team's signature | a 2-of-3 payment proves and verifies; a changed public input doesn't ([`proof.test.ts`](test/proof.test.ts)) |
| The contracts enforce the pool's rules | 259 Rust tests over the pool, verifier and membership trees (`pnpm contracts:test`) |
| A send that timed out is never treated as failed | confirmed, failed and unknown outcomes; unknown keeps the payment open ([`cancel-memo.test.ts`](test/cancel-memo.test.ts), [`docs/API_NOTES.md`](docs/API_NOTES.md)) |
| Lost devices are repaired by teammates, not a server | [`repair-flow.test.ts`](test/repair-flow.test.ts), [`repair-guards.test.ts`](test/repair-guards.test.ts) |
| Browsers and the server refuse circuit files the pool would refuse | each file's sha256 against the deployment record ([`artifact-cache.test.ts`](test/artifact-cache.test.ts), [`server-artifacts.test.ts`](test/server-artifacts.test.ts), [`circuit-hashes.test.ts`](test/circuit-hashes.test.ts)) |
| The whole app works in a real browser | play alone, invite links, approvals, direct chats ([`e2e/app.spec.ts`](e2e/app.spec.ts)) |
| No key material in the repo, tests can't reach the network | `pnpm guardrails` |

Fund-safety guards are checked by removing each one and watching its test fail (recorded in [`PROGRESS.md`](PROGRESS.md)).

---

## Engineering decisions

- **The signature is checked inside the proof, not by the contract.** The chain sees one valid proof per payment,
  so it never learns which members approved.
- **The relay is blind and write-once.** The first write to a slot wins, and each seat's slots end in a tag only
  that seat can make, so a member can't block another's approval.
- **Each device checks every payment itself** against the pool's own history before it signs, instead of trusting
  the proposer.
- **Repair needs teammates, not a server.** A new device gets its share back only when enough members compare its
  code and approve.
- **Hybrid post-quantum, not pure.** Every key exchange and signature we control pairs a classical algorithm with a
  NIST post-quantum one (ML-KEM-1024, ML-DSA-87) and needs both, so neither a quantum computer nor a flaw found later
  in the new algorithms is enough on its own.
- **One pool per asset, one asset per wallet.** A note only exists in the pool it was made in, so each wallet, screen
  and check is about one pool. The asset is in the wallet's address, so it can't be mixed up.
- **A send has three outcomes** (confirmed, failed, unknown). An unknown send is never treated as failed.
- **No service worker.** Every visit loads code from the server, whose build can be checked against this repo.

## What's scripted vs. real

- **The proving key came from a one-machine ceremony.** The ceremony ran on the public Perpetual Powers of Tau, but
  both phase-2 contributions came from the same machine, so whoever controlled it could forge proofs in this
  testnet pool ([`docs/CEREMONY.md`](docs/CEREMONY.md)).
- **"Try it alone" plays every member in one browser.** It is the real flow (key generation, approvals, proof,
  payment), but one device holds all the shares. A real wallet keeps each share on its own member's device.
- **The live attack run uses simulation.** The tampered spends are simulated by the real pool, which returns its real
  errors. Only the control deposit was sent.
- **Testnet money only.** Test XLM from Friendbot, and Circle's testnet USDC.
- **Everything else is real**: every deposit, payment and cash-out above is a testnet transaction you can open.

## Live product surface

One static app, served by Vercel with its backend on Railway behind the same address:

| Page | What it shows |
|---|---|
| [`/`](https://conclave-wallet.vercel.app) | What Conclave is, how a payment is approved, what outsiders see, and **Try it alone** |
| [`#new`](https://conclave-wallet.vercel.app/#new) | Make a team wallet: name, members, how many must approve, XLM or USDC |
| `#join=…` | Join a wallet from an invite link, then compare codes |
| `#w=<wallet>` | The wallet: balance, the payment guide, pay, receive, activity with receipts, members, messages |
| [`#approvals`](https://conclave-wallet.vercel.app/#approvals) | Every payment waiting for you, across all wallets on the device |
| [`#contacts`](https://conclave-wallet.vercel.app/#contacts) | The address book, and the team's shared one |
| [`#security`](https://conclave-wallet.vercel.app/#security) | Device lock (passkey or passphrase) and encrypted backups |
| `#pay=…`, `#repair`, `#chat=…` | A payment link with its check code, repairing a lost device, a direct chat |
| [`#docs`](https://conclave-wallet.vercel.app/#docs) | A searchable help centre: paying, receiving, security, privacy, how it works inside, the contracts |
| [`/health`](https://conclave-wallet.vercel.app/health) | The backend's state: relayer ready, history copy in sync, days of contract rent left |

## Deployed

| | Stellar testnet, deployed 26 Dec 2026 |
|---|---|
| Groth16 verifier | [`CBQSQFXU…MY2EYOO`](https://stellar.expert/explorer/testnet/contract/CBQSQFXUNOFI2EBZHMAH6X3WRTJ6AVAJTHC5RJDB425DEQM72MY2EYOO) |
| XLM pool | [`CDS6IEXQ…HOP3DYU`](https://stellar.expert/explorer/testnet/contract/CDS6IEXQY3UTTNAM4NWKXBIU3XW5PKRUPBRQST5RZDGZWHOPVHOP3DYU) |
| USDC pool | [`CB276KTU…SP4Q6Y4PCQ`](https://stellar.expert/explorer/testnet/contract/CB276KTULAHM3K2KLMVDYMQRZDFWQKTHN34QCYCVUIFRY3SP4Q6Y4PCQ) |
| Membership tree (ASP) | [`CASIY32M…D2AFFPGH`](https://stellar.expert/explorer/testnet/contract/CASIY32MVZMPZTMD63BIWINFCJZ443LDQQBCTQSXLXTXPEDFD2AFFPGH) |
| Non-membership tree (ASP) | [`CAL6QJCA…TOCXXGZQH`](https://stellar.expert/explorer/testnet/contract/CAL6QJCAQOI7FPWQHB2H375QYEBPQFHFYFSCJLWPFPRQR2HTOCXXGZQH) |

Every address, the proving key's sha256 and each circuit file's sha256 are in
[`deployments/testnet.json`](deployments/testnet.json). The server refuses to start, and browsers refuse to prove,
with any other files.

## Limitations

The headline gaps; the full list is in [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md), and who is trusted with what is
in [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md).

- **Testnet only and unaudited**, including our circuit change, the contracts, the signing library and the relay.
- **A one-machine ceremony** (above).
- **The proof is not post-quantum.** Groth16 on BN254 and FROST on Baby Jubjub are what Stellar can check today. A
  break would allow forged payments, but not reading old ones: notes, documents and key handovers are hybrid
  post-quantum.
- **Deposits and cash-outs are public** (amount and account). Only payments inside the pool are hidden.
- **One payment at a time per wallet**; batches run step by step.
- **One asset per wallet.** Moving between XLM and USDC means cashing out and adding again, which is public.
- **A malicious host could serve code that reads key shares.** The CSP stops injected scripts, not the host itself;
  the build fingerprint lets you check, but it doesn't prevent it.
- **The relay and relayer see IP addresses and timing.**

## Tech stack

**On-chain: rules and money**

| Technology | How Conclave uses it |
|---|---|
| **Stellar testnet, Soroban** | The pool, verifier and membership-tree contracts. Every deposit, payment and cash-out is a pool call with a proof. |
| **Stellar Private Payments** (Nethermind) | The pool circuits and contracts Conclave builds on (vendored at a pinned commit). |
| **Groth16 on BN254** | Every spend's proof, checked on-chain by the verifier contract. |
| **XLM and Circle's testnet USDC** | One pool each, on the same verifier. |

**Cryptography**

| Technology | How Conclave uses it |
|---|---|
| **circom 2.2.3, circomlib** | The circuit: the upstream joint-split transaction, plus the FROST signature check. |
| **snarkjs** | Makes the proof in a browser worker. |
| **FROST on Baby Jubjub** (frost-babyjubjub) | Threshold signing: distributed key generation, two-round signing, repair of a lost share. |
| **ML-KEM-1024 + X25519, ML-DSA-87 + Ed25519** (`@noble/post-quantum`, `@noble/curves`) | Sealing and signing every relay document, payment note and key handover, hybrid post-quantum. |

**App and server**

| Technology | How Conclave uses it |
|---|---|
| **React 19, Next.js 16** (static export) | The app. Strict CSP: every inline script allowed by its hash only. |
| **Node 24** | The server: relay, relayer, pool history copy and circuit files, in one process (`Dockerfile`). |
| **@stellar/stellar-sdk** | Reads the pool, and the relayer's submissions. |
| **Vercel** | Can serve the app, forwarding the backend's paths to the server (`vercel.json`). |
| **pnpm 11, Biome, Vitest, Playwright, GitHub Actions** | Install, lint, tests and CI: every push runs lint, typecheck, tests, the circuit build, the contract tests, the app build and the browser tests. |

## Project layout

```text
conclave/
├─ circuits/       the pool circuit with the FROST check, and the vendored upstream circuits
├─ contracts/      Stellar Private Payments' Soroban contracts (vendored) and their tests
├─ packages/
│  └─ frost-bjj/   frost-babyjubjub (vendored): FROST signing and the in-circuit Schnorr check
├─ src/
│  ├─ core/        setup, approval, proposals, repair, sealing, chat: shared by the app and tests
│  ├─ relay/       the blind, write-once relay
│  ├─ relayer/     checks and submits proofs
│  └─ server/      the server that runs them and serves the app
├─ web/            the app (Next.js)
├─ test/           offline tests (no network, no secrets)
├─ e2e/            browser tests
├─ live/           testnet runs (spend test XLM; CI never runs them)
├─ deployments/    the testnet record: addresses, key and circuit hashes, runs
├─ scripts/        build, ceremony, deploy, guardrails, Vercel output
└─ docs/           limitations, threat model, API notes, ceremony, deploy, demo script
```

## How to run

**Use it live (no setup):** open [conclave-wallet.vercel.app](https://conclave-wallet.vercel.app) and press
**Try it alone**. It runs a whole 2-of-3 wallet in one browser on Stellar testnet: setup, a payment, two approvals,
the proof and the send.

**Run it locally.** You need Node 22 or later, [pnpm](https://pnpm.io) (`corepack enable`), circom 2.2.3 and Rust.

```bash
pnpm install
cargo install --locked --git https://github.com/iden3/circom --tag v2.2.3 circom   # once
pnpm circuits:build && pnpm circuits:keys:dev   # compile the circuits; a throwaway proving key
pnpm dev                                        # the app on http://localhost:3000, a dev backend on :8787
```

Then open http://localhost:3000 and press **Try it alone**. Sending to testnet locally needs a funded
`conclave-relayer` identity in the [Stellar CLI](https://developers.stellar.org/docs/tools/cli)
(`stellar keys generate conclave-relayer --network testnet --fund`). A fresh development key works for tests and
local runs, but not against the deployed pool, whose verifier was made from one specific key.

**Environment variables.** `pnpm dev` and `pnpm test` need none. The hosted server
(`pnpm build && pnpm build:server`, then `node dist-server/main.js`, or the `Dockerfile`) reads these, with details in
[`docs/DEPLOY.md`](docs/DEPLOY.md):

| Variable | Meaning |
|---|---|
| `PORT` | port to listen on (default 8080) |
| `DATA_DIR` | where relay documents and the pool history copy are kept; must persist |
| `RELAYER_SECRET` | the relayer account's secret key, set in the host's secret settings, never in a file; without it the app is read-only |
| `PROXY_SECRET` | behind Vercel: a shared value so the backend only answers the site (set on both) |
| `TRUST_PROXY` | how many proxies sit in front of the server (2 behind Vercel) |
| `CONCLAVE_BACKEND_URL` | Vercel build only: the backend's https origin |

### Run the checks

No keys or funds needed.

```bash
pnpm lint
pnpm typecheck
pnpm test                                       # offline: no network, no secrets (a few minutes)
pnpm contracts:test                             # the Rust contract tests
pnpm build && pnpm e2e                          # the app, then the browser tests (E2E_CHANNEL=chrome for your Chrome)
pnpm guardrails                                 # no key material, no network from tests
```

## Commands that touch the network

These spend test XLM and need Stellar CLI identities. CI never runs them.

| Command | What it does |
|---|---|
| `pnpm live:first-payment` | A whole payment on the XLM pool: deposit, approvals, proof, private payment. |
| `pnpm live:first-payment:usdc` | The same on the USDC pool (needs a USDC trustline and test USDC on `conclave-relayer`). |
| `pnpm live:approval-flow` | The app's own flow on testnet without a screen: propose, check, approve, sign, prove, submit; a deposit, then a private payment to another team. |
| `pnpm live:attacks` | Tampered spends simulated by the real pool, and one valid deposit. |
| `pnpm live:keep-alive` | Extends the pools' and the verifier's rent, so they stay live. |
| `pnpm deploy:testnet` | Deploys the verifier, pools and trees, and writes `deployments/testnet.json`. Testnet only. |
| `pnpm ceremony …` | The proving-key ceremony (`docs/CEREMONY.md`); only `beacon` reads the network. |

Hosting the server and the app: [`docs/DEPLOY.md`](docs/DEPLOY.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Docs

- [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md): who is trusted with what, the 11 attacks, and what is not defended
- [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md): what is not handled
- [`docs/API_NOTES.md`](docs/API_NOTES.md): how each external system behaves, as observed or read from source
- [`docs/CEREMONY.md`](docs/CEREMONY.md): the proving-key ceremony and its record
- [`docs/DEPLOY.md`](docs/DEPLOY.md): running the server, and the app on Vercel
- [`docs/DEMO.md`](docs/DEMO.md): the demo script
- [`docs/UI_AUDIT.md`](docs/UI_AUDIT.md): the UI review, with before and after pictures
- [`CONTRIBUTING.md`](CONTRIBUTING.md): commands, rules and what CI runs

## What's next

| Step | Why |
|---|---|
| **An independent audit** of the circuit change, the contracts, the signing protocol and the relay | Nothing here has had outside review; it comes before any real money |
| **A multi-party proving-key ceremony** | Today both phase-2 contributions came from one machine; any one honest outside contributor removes that trust |
| **Signed releases of the app** | So a member can check the page they run is a reviewed build, not only compare fingerprints by hand |
| **Changing members without moving the money** | Today a new member list means a new wallet; resharing the key would keep the wallet |
| **Mainnet, only after the audit** | Testnet only until then |

## How it was built

Built during Stellar Hacks: Full Orbit, from 22 Dec 2026; [`PROGRESS.md`](PROGRESS.md) records the decisions and
each day's checks, and the git history the rest. Vendored code is marked as such and keeps its licence:
- Stellar Private Payments (Nethermind, Apache-2.0): the pool contracts in `contracts/` and circuits in `circuits/vendor/spp/`
- frost-babyjubjub (MIT): `packages/frost-bjj`

Libraries, used as dependencies: snarkjs and circomlib (GPL-3.0), `@noble/curves`, `@noble/hashes` and
`@noble/post-quantum`, `@stellar/stellar-sdk`, React and Next.js, qrcode-generator, and Fontsource fonts (OFL-1.1).
Every notice is in [`web/public/licenses/NOTICES.txt`](web/public/licenses/NOTICES.txt).

## License

Conclave's own code is [MIT](LICENSE). Code adapted from Stellar Private Payments (`contracts/`,
`circuits/vendor/spp/`, and `circuits/src/groupTransaction.circom`) stays Apache-2.0, and `packages/frost-bjj` is MIT.
The app bundle and circuit files include GPL-3.0 code (snarkjs, circomlib), so the combined app is offered under
GPL-3.0. Every third-party notice, the fonts included, is in
[`web/public/licenses/NOTICES.txt`](web/public/licenses/NOTICES.txt).

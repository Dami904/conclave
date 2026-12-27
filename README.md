# Conclave

**Shared money, private decisions.**

Stellar testnet · Soroban · Groth16 (circom) · FROST on Baby Jubjub · Apache-2.0 / GPL-3.0 bundle ([licences](#licence))

**A team wallet should not have to choose between "one person holds the key" and "everyone sees everything".**
Conclave lets `t` of `n` members approve each payment from their own devices, with no device ever holding the whole
key. Outsiders cannot see the balance, who was paid, or who approved.

Each member's device holds one share of a FROST key. A payment leaves a private pool only with a Groth16 proof that
checks the team's group signature inside the circuit, so the chain verifies "enough members agreed" without learning
which ones. Built on Nethermind's Stellar Private Payments and frost-babyjubjub.

> **Testnet only. Not audited.** Key shares are sealed on each device by a passkey or passphrase, and readable by the
> page while it is unlocked. A device without a lock, such as a quick "Try it alone" wallet, keeps them unsealed until
> a lock is set.

[Reviewer fast path](#reviewer-in-60-seconds) · [Evidence](#evidence-on-testnet) · [Architecture](#architecture) ·
[Limitations](#limitations) · [Run it](#run-it-locally)

## Reviewer in 60 seconds

- **No hosted copy yet.** Everything below runs locally; the contracts are live on testnet
  (`deployments/testnet.json`).
- **Try it alone:** the home page seats three members in one browser, so the whole flow (setup, propose, two
  approvals, proof, payment) runs without other people. A four-step guide on the wallet's page (add money, cash out,
  pay a second demo privately, see what outsiders saw) ticks each step only from a transaction that was really sent,
  and links it on stellar.expert.

| | |
|---|---|
| Unit, protocol and proof tests | 390 in 61 files, no secrets, no network |
| Browser tests | 4 (Playwright, the built app, an in-memory relay) |
| Tampered spends the testnet pool refuses | 5 of 5 (below) |
| Contracts on testnet | verifier, pool, two ASP trees, token |

```sh
pnpm install
cargo install --locked --git https://github.com/iden3/circom --tag v2.2.3 circom   # once
pnpm circuits:build && pnpm circuits:keys:dev    # a throwaway proving key made on your machine
pnpm test                                        # no secrets, no network
```

## Evidence on testnet

A browser run against the production server build (strict CSP, relayer signing through the Stellar CLI), using "Try
it alone" (recorded in `PROGRESS.md`; earlier scripted runs are in `deployments/testnet-runs.jsonl`):

- deposit 5 XLM: [`b248c85d…3f08c4f25`](https://stellar.expert/explorer/testnet/tx/b248c85d2f40e7f88b2488a8e6e82117deb58cd15a0b28db8656c9b3f08c4f25)
- cash out 1 XLM: [`7205f598…3016fac6d`](https://stellar.expert/explorer/testnet/tx/7205f59884526aea05769e2c863abe35f0fd95fdbaf03fe274b989f3016fac6d)

The post-quantum pool with the ceremony key (`CDS6IEXQ…P3DYU`, deployed 2026-12-26), scripted by
`pnpm live:first-payment`:

- deposit: [`c3170c0f…f7ffc5a44`](https://stellar.expert/explorer/testnet/tx/c3170c0f856f07d3b3e4d80b8b4b537acfa4c32507bf21b53c3ce79f7ffc5a44)
- private payment: [`5bc72e19…99844ed2e`](https://stellar.expert/explorer/testnet/tx/5bc72e1956c32c57ae9874b3b31d54d7ec4bd845519239a477aa80899844ed2e)

Each new note the pool stored is 1,680 bytes: a hybrid X25519 + ML-KEM-1024 box.

The USDC pool (`CB276KTU…4PCQ`, Circle's testnet USDC, same verifier), scripted by `pnpm live:first-payment:usdc`:

- deposit 10 USDC: [`459fb06e…42b546721`](https://stellar.expert/explorer/testnet/tx/459fb06e334aa9c8ebe695ce2fe08917af23e780f51da6655c93d5442b546721)
- private payment of 4 USDC: [`00711062…a0fb3d0c`](https://stellar.expert/explorer/testnet/tx/00711062c09ffa1a242eda82c346294956e5b08c9cdcc67a5a5f9409a0fb3d0c)

The USDC token contract reports the pool holding exactly the 10 USDC deposited. A browser run of "Try it alone" with
test USDC against the production build then added 1 USDC with two approvals:
[`c8ec462d…7ebdce597`](https://stellar.expert/explorer/testnet/tx/c8ec462da75fd5ab9c5c0a84c6faed35f42fab2c5edc90a5922b0ec7ebdce597).

Open any of these: the pool call carries a proof, commitments and nullifiers. Nothing in it names the members or who
approved. (A deposit and a cash-out show their amount and account; payments inside the pool hide those too.)

`pnpm live:attacks` sends tampered spends to the real pool by simulation; each is refused with the contract's own
error:

```
control (valid spend)      accepted
note swapped               WrongExtHash (10)
public amount raised       WrongExtAmount (6)
forged proof               InvalidProof (7)
expired approval           SpendExpired (26)
same spend again           AlreadySpentNullifier (9)
```

The note swap and the raised amount are what a cheating relayer would try; the forged proof and the replay are an
outsider's moves. The full list of attacks Conclave must stop, 11 in all (including pieces from two wallets, a relay
that edits or moves sealed documents, and one seat approving from two places), is tested off-chain in
`test/attacks.test.ts` and listed in `docs/THREAT_MODEL.md`.

## The problem

Teams, families and small groups share money all the time, and every option leaks something. A shared account means
one person can spend it. A multisig on a public chain shows everyone the balance, every payment and exactly who signed.
Conclave keeps the decision shared and the details private.

## What it does

- **Wallets for 2 to 9 members** with any threshold of at least 2, set up through invite links. Members compare a
  short code so nobody can slip in a fake seat.
- **XLM or USDC.** A wallet holds one asset, chosen when it is made; each asset has its own pool on the same
  verifier. A receive address says its asset (`conclave2.usdc.…` for USDC), and every member's device refuses a
  payment to an address for the other asset, whose note would land in a pool the recipient never reads. The USDC
  pool (`CB276KTU…4PCQ`, Circle's testnet USDC) was deployed on 2026-12-26 on the same ceremony-key verifier.
- **Payments:** pay another Conclave wallet privately, cash out to a Stellar account, or add test funds. Each has a note
  for the members, stays open for 1, 6 or 24 hours, and can be called off and proposed again.
- **Batches** of up to five payments, approved once and sent one after another.
- **Approvals inbox** across every wallet on the device, with optional browser notifications (no push server).
- **Activity** with receipts: who proposed, who approved, who signed, the transaction.
- **Payment requests** as a link or QR code.
- **Team messages** per wallet and per payment, and **direct chats** with anyone by a contact link.
- **Address book** on the device, plus an optional one shared with the team.
- **Device lock** with a passkey or passphrase. **Encrypted backup files.** **Repair a lost device** with your
  teammates, by comparing a 12-digit code.
- **Change members** by making a new wallet and moving the money across.
- **Docs in the app** (`#docs`): a searchable help centre for members and for the curious, with articles on paying,
  receiving, security, privacy, how it works inside, who is trusted with what, and the contracts on testnet.
- **Clear next steps**: returning visitors see their wallets first, making a wallet shows its steps, a demo wallet has
  a four-step guide and can be removed from the device, and a build fingerprint you can check against your own build.
  It installs as an app.
- **Post-quantum privacy.** Payment notes on the chain, relay documents and every key handover use hybrid
  X25519 + ML-KEM-1024 and Ed25519 + ML-DSA-87 (NSA CNSA 2.0 levels), so what is stored today stays private if the
  classical algorithms fall. The proof itself is not post-quantum; see the limitations.

**The loop:** propose → each member's device checks the payment itself and adds its signature share → the proposer's
device makes the proof → the relayer submits it → the pool pays.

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
    Pool["Pool contract"] --> Verifier["Groth16 verifier"]
  end
  Core <-->|"sealed, signed documents"| Relay
  Prover -->|"proof and public inputs"| Relayer
  Relayer -->|"transact"| Pool
  Mirror -->|"reads events"| Pool
  Core -->|"reads"| Mirror
```

The relay cannot read anything it stores: every document is sealed for the wallet and signed by a member. The relayer
pays fees and cannot change a payment without breaking the proof (see the attacks above).

| Where | What |
|---|---|
| `circuits/src` | the pool circuit, with the FROST signature check added |
| `contracts/` | Stellar Private Payments' contracts (vendored; changes in `CONCLAVE_CHANGES.md`) |
| `packages/frost-bjj` | frost-babyjubjub (vendored, MIT) |
| `src/core/setup.ts`, `setupSession.ts` | wallet setup: seats, key generation, the code check |
| `src/core/approval.ts` | FROST signing over the relay, stand-in rounds, cancelling |
| `src/core/proposal.ts`, `walletRunner.ts` | building and checking payments; each device's loop |
| `src/core/repair.ts`, `repairFlow.ts` | rebuilding a lost share (Laing–Stinson repair) |
| `src/core/batch.ts`, `move.ts` | batches; moving money to a new wallet |
| `src/core/chat.ts`, `directChat.ts` | team rooms and direct chats |
| `src/relay`, `src/relayer`, `src/server` | the relay, the relayer, the server |
| `web/` | the app |

## Engineering decisions

- **The signature is checked inside the proof, not by the contract.** The chain sees one valid proof per payment, so
  it never learns which members approved.
- **The relay is blind and write-once.** The first write to a slot wins, and per-seat slots end in a tag only that
  seat can make, so a member cannot block another's approval.
- **Each device checks every payment itself** before it signs, against the pool's own history, rather than trusting
  the proposer.
- **Repair needs teammates, not a server.** A new device gets a share back only when enough members compare its code
  and approve; nothing on the server can do it.
- **No service worker.** Every visit loads code from the server, whose build can be checked, rather than a copy kept
  from an earlier visit.
- **Hybrid post-quantum, not pure.** After the reported December 2026 NSA advisory (sources in `docs/THREAT_MODEL.md`), every key exchange and signature we control
  pairs a classical algorithm with a NIST post-quantum one and needs both, so neither a quantum computer nor a flaw
  found later in the new algorithms is enough on its own. Keys derive from the same 32-byte secrets, so storage did
  not change shape.
- **One pool per asset, one asset per wallet.** A pool is bound to one token at deploy time, and a note only exists
  in the pool it was made in, so a wallet that spanned assets would need a proof per pool for every move anyway.
  Keeping each wallet to one asset keeps every screen, balance and check about one pool. The asset is in the wallet's
  setup document and in its address, so it cannot be mixed up later.
- **External calls have three outcomes** (confirmed, failed, unknown); an unknown send is never treated as failed
  (`docs/API_NOTES.md`).

## Limitations

- **Testnet only and unaudited**, including our circuit change, the contracts, the signing library and the relay.
- **Proving key from a one-machine ceremony.** The ceremony ran (`docs/CEREMONY.md`), on the public Perpetual Powers of
  Tau, but both phase-2 contributions came from the one builder's machine, so whoever controlled it could forge proofs.
  The live testnet pool (deployed 2026-12-26) uses this ceremony key.
- **The proof is not post-quantum.** Groth16 on BN254 and FROST on Baby Jubjub are what Stellar can check today; a
  break of them would allow forged payments (not reading old ones). Notes, documents and key handovers are hybrid
  post-quantum. Details in `docs/THREAT_MODEL.md`.
- **Deposits and cash-outs are public** (amount and account). Only payments inside the pool are hidden.
- **One payment at a time per wallet**; batches run step by step.
- **One asset per wallet.** Moving value between XLM and USDC means cashing out and adding again, which is public.
  USDC deposits on testnet come from the relayer's own test USDC (Circle's faucet), capped per day.
- **A malicious host could serve code that reads key shares.** The CSP stops injected scripts, not the host itself;
  the build fingerprint lets you check, it does not prevent.
- **The relay and relayer see IP addresses and timing.**

All of them, in detail: [docs/LIMITATIONS.md](docs/LIMITATIONS.md). Who is trusted with what, and what is not
defended: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md). The latest UI review, with before and after pictures: [docs/UI_AUDIT.md](docs/UI_AUDIT.md).

## Run it locally

```sh
pnpm install
pnpm circuits:build && pnpm circuits:keys:dev   # needs circom 2.2.3 (above) and Rust
pnpm dev     # app on :3000 and a dev backend on :8787; sending needs a funded `conclave-relayer` Stellar CLI identity
```

A fresh development key works for tests and local runs, not against the deployed pool (its verifier was made from
one specific key). The production server and hosting are in [CONTRIBUTING.md](CONTRIBUTING.md) and
[docs/DEPLOY.md](docs/DEPLOY.md); the demo script is [docs/DEMO.md](docs/DEMO.md).

## Tests

```sh
pnpm test                                   # unit, protocol and proof tests (a few minutes)
pnpm build && E2E_CHANNEL=chrome pnpm e2e   # browser tests, with your installed Chrome
pnpm contracts:test
```

In the wallet tests the pool is faked (`test/fakePool.ts`): it computes the real circuit's witness for every spend,
so every constraint, the signature check included, must hold, but it does not make the Groth16 proof. Real proofs
are made and verified in `test/proof.test.ts`. `pnpm live:*` runs against testnet and spends test XLM; CI never runs
it.

## Credits

- [Stellar Private Payments](https://github.com/NethermindEth/stellar-private-payments) (Nethermind), Apache-2.0:
  the pool circuits and contracts.
- [frost-babyjubjub](https://github.com/nvnx7/frost-babyjubjub), MIT: FROST signing.
- snarkjs and circomlib (GPL-3.0), circom, @noble/* (MIT), @stellar/stellar-sdk (Apache-2.0), React and Next.js (MIT),
  qrcode-generator (MIT); the Sora and JetBrains Mono fonts (OFL-1.1).
- Built with Claude Code (an AI coding agent) working with the author.

## Licence

Our code is Apache-2.0 ([LICENSE](LICENSE)). The app bundle and circuit files include GPL-3.0 code (snarkjs,
circomlib), so the combined app is offered under GPL-3.0. Every third-party notice, including the fonts, is in
[web/public/licenses/NOTICES.txt](web/public/licenses/NOTICES.txt).

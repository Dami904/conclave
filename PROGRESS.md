# Progress

Status, decisions and proof for each step. Updated in the same change as the work.

**Deadline:** Fri 1 Jan 2027, 18:00 (UTC+1) (extended from 29 Dec 2026).

## Milestones

| Milestone | Target | Status | Proof |
|---|---|---|---|
| Team signature inside the private proof (2-of-3) | Dec 22 | Done | `test/group-spend.test.ts`, `test/proof.test.ts` |
| A 2-of-3 private payment accepted on testnet | Dec 23 | Done | `deployments/testnet-runs.jsonl` |
| Two browsers create one wallet | Dec 24 | Done | `test/setup.test.ts`, browser runs below |
| A private payment works on screen | Dec 25 | Done | browser run, tx in `testnet-runs.jsonl` |
| Cash out, receiving, play-alone | Dec 26 | Done | `test/play-alone.test.ts`, browser runs |
| Live link, attack tests, demo script | Dec 27 | Done | [conclave-wallet.vercel.app](https://conclave-wallet.vercel.app), `test/attacks.test.ts`, `pnpm live:attacks`, `docs/DEMO.md` |
| README, video, testers | Dec 28 | README and video done; outside testers not recorded here | `README.md`, [demo video](https://youtu.be/VTDpgb2q8js) |
| Submitted | Jan 1 | Not yet | |

## Decisions

- **D1 (Dec 22): build on Stellar Private Payments' circuits.** Our circuit `circuits/src/groupTransaction.circom` keeps
  its commitments, nullifiers, Merkle proof and Poseidon2 hashing, so their contracts can verify it. It changes who may
  spend: owner = Poseidon2(groupKey.x, groupKey.y, viewKey), and every spend carries a Schnorr signature by the group
  key, checked inside the proof.
- **D2: FROST over BabyJubJub** with `frost-babyjubjub` (MIT, vendored at a pinned commit in `packages/frost-bjj`),
  because its signatures can be checked cheaply inside a circuit.
- **D3: the signed message binds** every nullifier, every output, the public amount, the external data hash and an
  expiry ledger. It leaves out the Merkle root, so an approval survives the tree growing.
- **D4: the signature check has no off switch.** Placeholder (zero) inputs need it too.
- **D5: pin settled dependency versions** rather than override pnpm's minimum release age.
- **D6 (Dec 22): our own copy of the pool contracts** (`contracts/`, changes in `contracts/CONCLAVE_CHANGES.md`): the pool
  refuses a spend after its signed expiry ledger and passes the expiry to the verifier as the fourth public input. The
  verifier embeds our circuit's key.
- **D7: the app computes the pool's external-data hash itself** (`src/core/extData.ts`). A fixed example is asserted in
  both the JavaScript and the Rust tests, so they cannot drift apart.

## Testnet accounts (public addresses; secret keys are in the Stellar CLI key store, never in the repo)

| Role | Address |
|---|---|
| Pool admin (`conclave-admin`) | `GDBK2KVQRBP6XD7COUSQZLVWUBVZBQCS6SU35LMPRVCBCVR6IGXXJMFA` |
| Payment submitter (`conclave-relayer`) | `GAZGXJTOXD7TFVQTLP2BKXH5V2FBYWAPA2GMPZWD7KH4RR3NVU2NOXXV` |

## Log

The log below covers 22 and 23 Dec in detail, then 29 Dec. The work of 24 to 28 Dec (post-quantum sealing, the
USDC pool, the ceremony, the testnet redeploy, hosting on Vercel and Railway) is recorded in the git history and in
the dated sections of `docs/LIMITATIONS.md`.

- **2026-12-22:** Project created. Circuit written: 17,460 constraints at full size (tree depth 20). 17 tests on the
  spending rule pass: any two of three members can spend; one member, another team, a forged signature, the view key
  alone, changed amounts, recipients, external data or expiry, a reused signature, created money, overdrawn
  withdrawals, a double spend and an unknown root are all refused. A sabotaged copy of the circuit without the
  signature check lets the forged spend through, so the refusals come from that check.
- **2026-12-22 (afternoon):** Copied the pool contracts and added the expiry check. 147 pool tests and 13 pool-core
  tests pass, including three of ours: a spend after its expiry is refused, one up to its expiry is accepted, and the
  contract's external-data hash equals the app's. Created and funded the two testnet accounts above.
- 2026-12-22 13:50: App-side pieces added, all tested: pool tree copy (`src/core/merkle.ts`, matches the
  contract's empty-slot table at levels 1/2/20/32 and the circuit's roots), spend builder (`src/core/spend.ts`),
  snarkjs-to-Soroban proof encoding (`src/core/proof.ts`), blind relay (`src/relay/`, write-once slots, default
  deny), sealed documents (`src/core/seal.ts`, XChaCha20-Poly1305 + per-seat Ed25519, padded). `docs/API_NOTES.md`
  written. Live script `live/first-payment.live.ts` ready (`pnpm live:first-payment`). 45 tests pass.
- 2026-12-22 13:50: Proof key setup had hung for 40 min. Cause: `dev_15_final.ptau` was cut off when the first
  run timed out mid-write, and snarkjs stalls on it instead of failing. Fixed `scripts/dev-keys.mjs`: each step
  writes `*.partial` and renames only on success; the .ptau's section table is checked before reuse. Rerunning.
- 2026-12-22 13:58: Added pool history from contract events (`src/core/history.ts`: refuses gaps, ignores
  repeats) and encrypted notes for receiving (`src/core/noteBox.ts`: X25519 key from the view key, fixed
  112-byte boxes, bound to the owner value). Live script now rebuilds the tree from events, sends real
  encrypted notes, and checks the receiving team finds its payment. Deploy script now stops on any empty
  result, logs CLI output to `deployments/deploy-*.log`, and records `deployedLedger`.
- 2026-12-22 14:10: Dev proof keys made (prepare 19 min, setup 35 s). Full-size proof test passes (~6 s).
- 2026-12-22 14:27: Testnet deploy, part 1. Build now goes through `stellar contract build` run inside
  contracts/ (soroban-sdk 29 refuses plain cargo; rustup needs contracts/rust-toolchain.toml). Deployed:
  policy trees CASIY32MVZMPZTMD63BIWINFCJZ443LDQQBCTQSXLXTXPEDFD2AFFPGH and
  CAL6QJCAQOI7FPWQHB2H375QYEBPQFHFYFSCJLWPFPRQR2HTOCXXGZQH; verifier
  CDUXZMOZ4NQFFYHOXV75FPAWJLJUC7J2FYFBTG4UKQREMUPG6NUJHHFM (fetched code = local build, our vk).
  Pool deploy refused: TxInsufficientBalance. Testnet charges ~0.12 test XLM per byte of uploaded code
  (2,644 / 5,083 / 643 XLM for the three uploads); admin has 1,542 left, the 44 KB pool needs ~5,700.
  Deploy script made resumable (`deployments/testnet.state`) with a separate paying account (`PAYER`).
- 2026-12-22 14:38: **Dec 23 milestone reached: first 2-of-3 private payment on testnet.**
  Pool CBAIKIV6AU3UAVFCQX5DL7F4ZD2EVBJBBWSU3R2CV4ZAJ35XYZKTFV4D (code = local build, admin = conclave-admin,
  paid for by conclave-deployer GB4QU55YW3WUOXKCTC4QJAIPPJKCYIOA762P64CAJ5KURBK4QFILEAW5).
  Deposit of 10 XLM (alice+bob approved): e3233da4ba07ec498304b70acd6da2123e65167c3870bd2e8ad348cdbf0a50f2.
  Private payment of 4 XLM to another team (bob+carol approved):
  e6635fec566c985526b55c54c75c0ac1ade90f2f7bd7cba82b68c81edb5ded32. Pool root matched the app's tree after
  each step; the receiving team found its 4 XLM note by scanning events. Record: deployments/testnet-runs.jsonl.
- 2026-12-22 14:38: Bug found on the way: overlapping calls on one circom witness calculator corrupt each other
  (7/8 wrong in a test). Fixed with a serializing wrapper and sequential hashing in prepareSpend; covered by
  test/spend.test.ts (full-size circuit) .
- **Cost warning:** each `transact` cost ~870 test XLM in fees (884.76 and 862.88). The relayer has 8,242 left,
  about 9 more spends. Must be investigated before testers use it (which resource dominates; whether the
  CLI over-estimates; batching). Friendbot only funds new accounts.
- 2026-12-22 14:55: Fee investigation (`scripts/tx-cost.mjs`, `docs/API_NOTES.md` "Testnet fees"): `transact` fees
  are ~100% rent, because each payment extends the 44 KB pool code by a day (~900 XLM). Keeping the pool alive
  costs ~1,000 test XLM per day at testnet prices. Pool code currently lives to ledger ~6,540,063 (~Dec 31).
- 2026-12-22 15:00: **Pool v2 deployed without the per-payment code extension.**
  Pool v2: CABZ6B6NGZUCV5QD42X6CAHAJNMN6DCPB65XTXZJRNI4XJZP4I2Q4J6X (code = local build, admin = conclave-admin,
  paid by conclave-deployer-2 GCSGEWU6SNK546JOI7MGWSIICBFBUZVLZBZF4IVCRCYW4VK25KCKUHW3, 4,118 left).
  v1 record kept in deployments/testnet-pool-v1.json (its first-payment hashes stay valid evidence).
  Payment flow re-run on v2: deposit 883a54bcd950f8d5d48ccb562f3a38764e70c68e42161fd8966a04f515798d71 (150 XLM fee),
  private payment ac14f199cea231f63a93523dd0d185a7b462a1ee68945af6f895af4369235bd3 (126 XLM fee), down from ~870.
  Remaining rent: `verify_proof` still calls `extend_contract(verifier)` (+1 day on the 4.6 KB verifier code,
  ~116 XLM) — missed before the redeploy. Left as is to keep the repo equal to the deployed code; it tapers once
  the verifier reaches its 30-day target (~20 payments). Removing it needs another redeploy (~5,900 XLM).
  Keep-alive: `scripts/keep-alive.sh DAYS` (dry run by default). Relayer ~7,950 XLM ≈ 55 payments.
- 2026-12-22 15:40: **Dec 24 milestone reached early: browsers create one wallet.** Invite link (`src/core/invite.ts`,
  secret after `#`), sealed boxes to one seat (`src/core/box.ts`), setup state machine (`src/core/setup.ts`: seats,
  code check, FROST key generation over the relay, view key, group-key agreement), relay client and session runner,
  and the first app screens (`app/`, Vite 8.4.4, dev relay inside the dev server; `pnpm dev`). Verified in Chrome:
  three tabs (`?device=alice|bob|carol`) made a 2-of-3 wallet, each picked the others' codes, all three showed the
  same team key; reload keeps it; no console errors. Tests: `test/setup.test.ts` (6) incl. the key made through
  the relay signing a payment the circuit accepts; code-check gate verified by disabling it (3 tests fail).
  Library note: noble 2.4 round3 needs round 2's in-memory caches; we rebuild them from saved state.

## 2026-12-22 — Dec 25 milestone: a private payment works on screen

- **Core:** `wallet.ts` (scan the pool for the team's notes), `proposal.ts` (build/check proposals in plain words, `pastWords` for history), `approval.ts` (FROST over the relay: commit, signing set, share, aggregate, each share verified), `walletRunner.ts` (per device: check every open proposal itself, sign only if chosen, proposer proves and sends; one open proposal at a time).
- **Relayer** `src/relayer/transact.ts`: checks the request (ext-data hash matches the proof, deposits capped at 100 XLM, only cash-outs may name another recipient), then submits with the CLI identity `conclave-relayer`. Three outcomes: confirmed / failed / unknown; a resend is safe (nullifier checked first). Now asynchronous so the dev server keeps serving while it submits.
- **Browser:** `app/engine.ts` (circuit hashing via circom_runtime, RPC sync, relayer calls), `app/prover.worker.ts` (Groth16 off the main thread), `app/walletView.ts` (balance, receive address, propose / approve, history with explorer links, one signing tab per device via Web Locks).
- **Dev server:** `/artifacts/*` is an allowlist (circuit wasm + zkey only); `server.fs` locked down (ptau, build/, CLI identities, private notes now 403); dev relay stores to `.dev-relay/` (gitignored) so a restart loses nothing.
- **Bugs found in the browser run and fixed (each with a test):**
  - Overlapping relay reads appended the same documents twice → repeated approval → FROST "invalid parameters". Reads now run one at a time and keep each path once. Test fails without the fix (33 vs 11 docs).
  - A Vite restart wiped the in-memory relay and the finished wallets fell back to setup. Finished wallets now open from their saved keys; teammates' seat keys are pinned in the saved state; a later seat claim with a different key is refused (test fails with the guard removed).
  - Proofs on the main thread blocked the page → Web Worker. Proof errors are shown, not swallowed; a definite refusal is not resent every 4 s.
- **Verified on testnet (pool v2), all SUCCESS:** browser deposit `1317409415c2…ae2a`, browser private payment `67a7176e3c8f…6e63` (both Receiver devices show 2 XLM; both payer devices show 3 XLM); `pnpm live:approval-flow` twice (latest `270bbed7…106a`, `51726531…ff40`). Logged in `deployments/testnet-runs.jsonl`.
- **Checks:** 85 tests / 16 files pass; tsc clean; `pnpm build` ok (main chunk 973 KB, split later).
- **Known gaps:** old test wallets from before seat-key pinning can't be reopened (their test XLM stays in the pool); nonces of a proposal that vanished from the relay are not cleaned up; bundle size.

## 2026-12-22 — Dec 26 work: cash out and receiving

- **Cash out works.** Proposal → each device checks "Cash out 1 XLM publicly to GB4QU5…EAW5. 2 XLM stays in the wallet." → approvals → proof → relayer. The form says what becomes public. Fake-pool test (amount, recipient, change, history wording; refuses more than the balance and bad accounts), live run (`5f8b1cfe…ada4`, conclave-admin +1 XLM exactly) and browser run (`104b892e…9b73`, conclave-deployer +1 XLM exactly).
- **Receiving shows.** The runner lists notes that are not outputs of the team's own proposals as received; the screen shows "2 XLM received privately · ledger 6385659". Tested: deposits and change are never "received"; the payee sees exactly the payment.
- **Pool history that outlives RPC's ~7 days.** `HistoryMirror` (dev server) follows the pool, saves `.dev-relay/pool-history.json`, serves `GET /pool/history?from=N`. Browsers cache their own copy, add the mirror's part, then RPC's newest. Untrusted: the runner checks the tree root with `is_known_root` and its unspent notes with `is_spent` (read-only simulations, no account). Tests: a changed commitment is refused and the cache dropped; a hidden spend is caught; each test fails with its guard removed. Codec tests for gaps and disagreements.
- **Relayer outcome bug fixed (found by the live cash out):** a submission timeout was reported as FAILED because the CLI always prints "Simulating…". Now FAILED only for a simulation refusal with no send; everything else is UNKNOWN, settled by the nullifier (also checked after a refusal, which can mean "already spent"). Real CLI output samples in `test/relayer-classify.test.ts`. That attempt did not land (checked on Horizon). Live script now retries UNKNOWN like the app.
- **UI fixes:** buttons were disabled during background refreshes (a click did nothing); now only during the member's own action. Runner passes never overlap (concurrent callers share one pass), so signing state has one writer. Tested.
- **Checks:** 97 tests / 18 files pass; tsc clean; build ok. Docs: THREAT_MODEL (mirror, relayer), API_NOTES (CLI outcome rules, read-only calls).
- **Still to do from Dec 26:** play-alone (one browser holds every share, marked demo only).

## 2026-12-22 — Dec 26 work: play alone

- **"Try it alone (demo)"** on the home screen: one click sets up a 2-of-3 wallet with Alice, Bob and Carol all in this browser (about 1 s). `src/core/playAlone.ts` runs the real setup through the relay for every member and does the code check automatically. Every member's state and signing state is saved (read-modify-write per member).
- **Wallet screen in demo mode:** a dashed "Demo only" banner explains that this browser holds every share; each proposal has "Approve as Alice / Bob / Carol"; a runner per member checks, signs only for its own seat, and the proposer sends. One approval leaves it at "1 of 2 (Bob)" and nothing moves.
- **Verified in Chrome on testnet**, as a fresh visitor: deposit 5 XLM (`c8383678…e17a`), private payment 2 XLM to the Receiver wallet, which lists it as received (`66507655…0492`), cash out 1 XLM after reloading the page mid-proposal (`ee84f196…eb9c`). No console errors.
- **Tests:** `test/play-alone.test.ts` (real setup for three members on a memory relay; one approval is not enough, two different members are); fake pool moved to `test/fakePool.ts`. 99 tests / 19 files pass; tsc clean; build ok.
- **Dec 26 row done:** cash out, receiving, play alone. Next (Dec 27): the attack tests, putting it online, demo script.

## 2026-12-22 — Dec 27 work (backend): attack tests, hosted relayer, production server

- **Attack tests** `test/attacks.test.ts`: the 10 attacks Conclave must stop (listed in `docs/THREAT_MODEL.md`), one block each (15 tests). New coverage: pieces from two wallets, relay changing or moving a sealed proposal, relayer swapping an encrypted note, one seat approving from two places.
- **Bug found by #8 and fixed:** a seat that approved from two places kept the losing commit's nonces and could later write a broken share into its write-once slot, blocking the spend. Now a refused commit drops its nonces, and a device signs only if the relay shows its own commitment. Both guards fail their tests when removed.
- **Against the real pool (testnet, simulation only)** `pnpm live:attacks`: control accepted; note swapped → WrongExtHash (10); public amount raised → WrongExtAmount (6); forged proof → InvalidProof (7); expired approval → SpendExpired (26); same spend again → AlreadySpentNullifier (9). One real tx (the valid deposit).
- **Hosted relayer** `src/relayer/sdkGateway.ts`: builds the call from the pool's on-chain spec, simulates, signs with `RELAYER_SECRET` from the environment, sends and waits; explicit three-state classification. Encoding checked against the real pool by simulation (no key used). **Bug found and fixed:** the client returns `Result<bool>` as `{ value }`, so `isSpent` always said false; `readBool` unwraps it and never turns an unclear answer into false (unit-tested). Relayer split into checks + `PoolGateway` (CLI for dev, SDK for hosting).
- **Production server** `src/server/app.ts` + `main.ts` (`pnpm build:server`, `pnpm start`): built app with CSP/security headers, relay (file store in `DATA_DIR`), history mirror, allowlisted circuit files, relayer with rate limits (per visitor per hour, global per day) and a body size cap; read-only without `RELAYER_SECRET`. 7 server tests (path traversal, allowlist, headers, limits). Ran locally on :8090: app, zkey and mirror served; relayer correctly reports "not configured". Dev plugins now set up only when `pnpm dev` starts, so `pnpm build` works on a host without the Stellar CLI.
- **Not done:** signing + sending through the SDK gateway on testnet (needs a key in the environment: the owner's call); deploying (needs the hosting account); demo script.

## 2026-12-22 (evening) — backend: hosting readiness, CI, contract lifetime

- **Contract lifetime found:** the pool instance and code expire at ledger ~6,505,800 (≈ Dec 29, the deadline day);
  verifier ≈ Jan 21. Extending costs ~1,360 test XLM per day (pool code). ASP contracts are never read with policy
  flags 0, so they were taken out of `scripts/keep-alive.sh` (would have cost ~650/day for nothing). Decision pending.
- `/health` reports contract lifetimes (`src/server/lifetime.ts`), and the server logs an error under 3 days.
- Hosted relayer restores an archived pool automatically (`restore: true`, signed path only).
- The server refuses to start unless the proving key's sha256 matches `deployments/testnet.json` (checked: the zkey's
  exported verification key equals the deployed one). Dockerfile + `.dockerignore` + `docs/DEPLOY.md`.
- **CI** `.github/workflows/ci.yml`: circuits, throwaway dev key, typecheck, tests, both builds, cargo fmt, clippy,
  contract tests, no secrets. Its contract steps run locally first, and they found that `contracts:test` could never have
  run (the verifier needs `VERIFIER_VK_JSON`): fixed with `scripts/contracts-test.mjs`. 259 contract tests pass.
  Docker image not built locally (Docker Desktop not running); the same bundle was run with node: health, headers OK.
- App tests: 127 passed (22 files). Nothing committed.

## Pending: keep the pool live until a month after the deadline (decided 2026-12-22)

- Target: pool + verifier live until ≥ Jan 30 2027 (deadline Dec 29 + 1 month + margin). Quoted ≈ 50,760 test XLM
  (pool code 48,628; pool instance 215; verifier 1,918).
- **Only once the contracts are final (no more redeploys).** Until then the funds are kept.
- Funded for it (testnet faucet, 2026-12-22): `conclave-keepalive-1` … `-4`, 10,000 test XLM each, plus admin,
  deployer, deployer-2 (~10,400). The relayer's balance is kept for payments (top-up needed later; ask first).
- Steps (each ~7 days, ~9,500 test XLM, each paid directly by one account, no transfers), re-quote first:
  `PAYER=conclave-keepalive-1 bash scripts/keep-alive.sh 14 --send`, then `-2` → 21, `-3` → 28, `-4` → 35,
  deployer accounts → 40. Check `/health` (`soonestExpiryDays`) after each.

## 2026-12-22 (night) — backend: hosted relayer sends for real; full hosted stack in a browser

- SDK gateway takes any signer; `cliSigner` signs through `stellar tx sign` so the key stays in the CLI store.
  `pnpm live:attacks` now sends its valid deposit through the hosted path: confirmed (`27773788…edc2`), and the same
  request again is settled by its nullifier without resending.
- `/health` shows the relayer's balance and logs an error under 1,000 test XLM.
- Production build + server (`RELAYER_CLI_IDENTITY` for local runs) + Chrome: Play alone setup and a 1 XLM deposit
  through the hosted stack, confirmed on Horizon (`75182fb5…`). **Bug found:** the CSP blocked snarkjs's Blob-URL
  proving threads, silently (proof never finished). Fixed (`worker-src 'self' blob:`, script-src unchanged) with a test.
  **Second finding:** a worker keeps the CSP of its cached response, so worker files are now revalidated, not cached
  forever (test).
- Fees are set by storage touched, not by the sending path (9–44 XLM deposits; ~130–158 for earlier payments).

## 2026-12-23 — review agents (CLAUDE.md gate): dx-auditor and reliability-auditor

Both first returned FAIL. Fixed:

- **Device recorded a payment as sent on the relayer's word.** A relayer (or a competing payment that spent the same
  note) could make a device show "Paid X to Carol" for a payment that never happened. Now "sent" is written only when
  the spend's own outputs appear in the pool history; otherwise it sends again after ~60 ledgers. Relayer: "already
  applied" needs both nullifiers spent; one spent is a definite no. Tests fail with each guard removed.
- **Relayer:** temporary network rejections (`txBadSeq`, balance, fee, too late) are UNKNOWN, not FAILED; one
  submission at a time per account; stricter request checks (proof sizes, decimal inputs, account format); every
  unclear reason names the tx hash; failed reads and sends are logged. Each guard tested and removal-checked.
- **Server:** bodies capped while reading (96 KB; 32 KB for a payment); visitor address from the right of
  X-Forwarded-For (`TRUST_PROXY=N`); deposits capped at 500 test XLM a day; limits answer "unknown, retry after";
  an error after sending is "unknown", never "bad request"; balance read cached; RPC errors no longer read as
  "archived".
- **Device:** a relayer answer is believed only when well-formed with a matching status; unclear answers wait 30 s
  doubling to 10 min (or the server's retry-after); the proof is reused, and a reused proof that is refused is
  remade once (an aged root); a signature share is saved before publishing and republished until the relay has it.
- **History copy:** survives a damaged file (`.bak`, then empty, logged), writes durably (fsync), rewrites only on
  change or every 30 min (so the RPC position never goes stale), sync errors shown in `/health`.
- **Repo/CI:** `pnpm lint` (Biome) and `pnpm guardrails` (tested against a throwaway repo); `contracts/target` and test
  snapshots were not ignored (9,674 files would have been committed); `packageManager` pinned; CI split into jobs
  with realistic timeouts, rustup install, `--locked`; deploy script now records `provingKeySha256`; LICENSE files;
  `CONTRIBUTING.md`; tests fail early with the fix when the circuit build is missing; docs corrected (no
  "published build fingerprints" claim; the ten attacks listed in the threat model).
- Flaky test: one proof-heavy test timed out under parallel load (60 s limit, 43–73 s runs); limit now 180 s.
  One earlier run had 3 failures while both agents were also running; not reproduced in 6 runs since.

### Review rounds 2–4 (same day): both agents PASS

- dx-auditor: PASS on re-review (nit fixed: DEPLOY.md uses `pnpm live:keep-alive`).
- reliability-auditor: FAIL, FAIL, then PASS. Found and fixed:
  - **The transient-error fix did not work on the real SDK.** SDK 17 decodes `errorResult` as `{ result: { type } }`;
    the code read the old accessor API, so every rejection was still "failed". The test had used a hand-made fake.
    Now read from real decoded XDR bytes in the test, and the default flipped: only codes meaning "never valid as
    built" are failed; anything else, or unreadable, is unknown. Lesson: test parsers against real bytes.
  - Deposit budget: reserved before sending, counted once per spend, released when nothing was spent or nothing
    reached the network; public inputs must lie in the BN254 field (junk requests had held budget all day).
  - Relayer: "already spent?" re-checked inside the queue (a queued duplicate is not sent twice); the "one input
    spent" second look happens outside the queue; Docker health fails on a stuck or never-synced history copy.
  - New tests: mirror save to disk, send/poll against a fake network, the device's refusal path. Each new guard
    removal-checked.
- Gates: lint, guardrails (179 files), typecheck, both builds, contracts:test, clippy; full suite 177/177 (129 s).
  A later full run took 22 minutes with one test timing out at 1,222 s while ~3 GB RAM was free; the same file alone
  passed 12/12 (that test 16 s). Heavy runs on this machine stall under memory pressure.

## 2026-12-23 — plan recheck: missing-member stand-in (a plan item that was never built)

- Rechecked every backend/contract line of PLAN.md against the code. Missing: "Missing member: another member steps in
  with fresh numbers". Everything else was there.
- Built: signing rounds (`src/core/approval.ts`). If the signing set is fixed but a share is missing for 10 minutes, a
  member who approved opens the next round from its own slot (`spend/<id>/round/<r>/<seat>`, at most 5); approvers
  re-commit with fresh nonces; earlier rounds' nonces are deleted unused. A fully signed payment whose proposer is gone
  is sent by another member after 10 minutes. A definite pool refusal is recorded (`spend/<id>/refused`, counted only
  from the proposer or an approver, retried until written) so no member resends it.
- Tests: quiet signer replaced by the third member (not before the wait); returning member's old nonces deleted;
  proposer gone → another member sends; refusal seen by all; early or non-approver round docs ignored. Guards
  removal-checked (round gating, per-round nonce key, stale cleanup, the wait).
- Found on the way: dropping one proposal's nonces discarded every pending share (fixed); a shared round slot could be
  blocked by one ignored write (made per seat); members can squat each other's relay slots, documented in the threat
  model (stall only; fix not built).
- Licences: snarkjs, ffjavascript, wasmcurves and circomlib 2.0.5 are GPL-3.0 (not LGPL as upstream's note says).
  The app ships `/licenses/NOTICES.txt` with the GPL-3.0 text and offers the combined work under GPL-3.0.
- reliability-auditor: PASS (twice, after follow-ups). Gates green; full suite 186/186 (132 s).

### Relay slot fix (same day)

- Every per-seat relay document now ends in a tag from the writer's own key share
  (`spend/<id>/commit/<seat>/<tag>`, `ownSlot` in `src/core/approval.ts`): other members cannot predict it, so they
  cannot pre-write a seat's slot; two tabs of one seat still collide. Untagged documents from older wallets still read.
- Also fixed: any member's "sent" stopped everyone sending. A device now believes "sent" only when the proposal's own
  output is on the pool; the proposer's record is preferred over others'.
- Attack test 11 (squat every predictable name + a fake "sent"): payment still goes through; fails without the tags
  and without the on-chain check. Three tests that matched untagged paths were updated, one of them had become vacuous.
- reliability-auditor: PASS. Gates green; full suite 187/187 (217 s).

### 2026-12-23: UI pass, moved to React + Next.js
- The app is now React 19.3.1 + Next.js 16.5.3 (pinned, older than the release-age limit) in `web/`, built as a static
  export and served by the same hardened server (`src/server`). The old DOM app in `app/` is gone; the engine and the
  prover worker carried over unchanged.
- CSP kept strict: no 'unsafe-inline'. `scripts/build-web.mjs` records the sha256 of every inline script Next.js emits
  (`dist/csp-hashes.json`) and the server allows exactly those; the Turbopack worker entry is served no-cache. Server
  test updated first and seen failing.
- Design: editorial serif hero, "what outsiders see" table (public vs hidden), how-it-works, setup stepper, balance
  card, members by name, payment cards with a progress track and per-seat state, proof progress bar, empty states,
  footer with testnet notice and licences link. Light and dark follow the system.
- Verified in Chrome against the production server build (strict CSP, CLI-identity relayer) on testnet, play-alone:
  deposit 5 XLM `b248c85d2f40e7f88b2488a8e6e82117deb58cd15a0b28db8656c9b3f08c4f25`, cash out 1 XLM
  `7205f59884526aea05769e2c863abe35f0fd95fdbaf03fe274b989f3016fac6d`.
- Found and fixed in that run: a refresh asked for during another was dropped (now queued); seats showed "to sign"
  while the proof was being made; "Approve as" buttons stayed after the threshold; the cash-out track said "Sent
  privately"; the "Proposed" confirmation was cleared at once (now fades after 8 s).
- Gates: lint, guardrails (194 files), typecheck (root + web), build, build:server; full suite 187/187.

## 2026-12-29: fixes found while filming the demo

- **Payments cut the recipient's address to 200 characters.** A receive address is about 2,100 (it carries an
  ML-KEM-1024 key), so a payment's check code differed from the payee's own and no address-book name matched. The
  whole address is kept now (`src/core/walletRunner.ts`); test `a payment carries its whole receive address…` failed
  first.
- **A setup tap could be dropped** while a background read ran, and a stray second tap on an answered seat could stop
  setup. Taps now wait their turn (`web/lib/oneAtATime.ts`) and `confirmCode` ignores taps on answered seats, a stopped
  setup or a made key. Tests failed first; the queue test fails with the old drop restored.
- **A silent relay could freeze a device.** Every relay call (headers and body) gives up after 30 s; a timed-out write
  is reported as unknown (`test/relay-timeout.test.ts`).
- **A timed-out approval write stalled the payment.** Lost on the way: nothing re-sent it. Landed with its reply lost:
  a re-send got 409 and the device dropped its own nonces. Now the saved commitment is sent again, and a 409 is checked
  against the slot before nonces are dropped (`test/commit-retry.test.ts`). Guard-checked: with the slot check
  disabled, the "taken" test fails. A called-off payment is never re-sent (tested).
- reliability-auditor: PASS on each change. Gates: lint, typecheck, 460 TypeScript + 259 Rust tests, 4 browser tests,
  CI green on `4f86c92`. Vercel and Railway deployed from that commit; `/health` ok.


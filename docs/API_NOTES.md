# API notes

How each external system behaves, as observed or as read from source. Entries marked **(source)** come from reading
code; **(observed)** from a run on testnet. Update when measured.

## Pool contract: `transact`

- **Synchronous.** A successful Stellar transaction means the spend happened: nullifiers marked, commitments inserted,
  tokens moved (pool.rs `internal_transact`, all checks before any state change). **(source)**
- **Naturally idempotent on the action.** Every spend marks its input nullifiers as spent. Submitting the same proof
  again fails with `AlreadySpentNullifier` (error 9), so a resend can never pay twice. **(source)**
- **Three states for the app:**
  - CONFIRMED (relayer): the transaction succeeded, or `is_spent` is true for **both** input nullifiers. Input 0 can be
    a note that a competing payment spent, so one spent nullifier alone proves nothing; only one spent is FAILED ("a
    note in this payment was already spent by another payment").
  - CONFIRMED (device): a device records a payment as sent only when its own two output commitments, random per
    proposal, appear in the pool history. A relayer's "confirmed" alone is not enough; if the outputs do not appear
    within ~60 ledgers, the device sends again.
  - FAILED: the transaction was rejected with a pool error before inclusion (simulation failure, or an error code),
    and the nullifiers are not both spent. `sendTransaction` ERROR is FAILED only for codes meaning the transaction
    can never be valid as built (`txMalformed`, `txBadAuth`, `txNoAccount`, ...); any other code (`txBadSeq`,
    `txInsufficientBalance`, `txInsufficientFee`, `txTooLate`, ...) or an unreadable one is UNKNOWN. **(observed)**
    SDK 17 decodes `errorResult` as a plain object, `{ result: { type: "txBadSeq" } }`, not the older accessor API;
    tested against real result bytes.
  - Before saying "one input already spent" (FAILED), the relayer reads both nullifiers again after ~one ledger:
    two parallel reads can straddle the ledger where this very spend landed.
  - UNKNOWN: timeout, dropped connection, a rate limit (HTTP 429), a 5xx or a body that is not a result. The device
    resends the same proof after a wait (30 s, doubling to 10 minutes). The proposal expires at its expiry ledger,
    after which approvers refuse it; the relayer itself never turns UNKNOWN into FAILED.
- **Expiry:** refused after the signed expiry ledger (`SpendExpired`, 26), checked against the ledger sequence.
- **Errors worth handling:** 7 InvalidProof, 8 UnknownRoot (the tree moved past the root's history: rebuild the proof
  with a newer root; the team's signature does not cover the root, so no new approvals are needed), 9
  AlreadySpentNullifier, 10 WrongExtHash, 26 SpendExpired.
- **Root history:** the pool accepts recent roots, not only the latest (`is_known_root`). **(source)**

## Stellar RPC

- `getLatestLedger` gives the sequence used for expiry. **(observed)**
- Events are kept for about 7 days, so the tree must also be rebuilt from our own stored copy. **(source: upstream
  README)** Done: the history mirror (`src/relayer/historyMirror.ts`, `GET /pool/history?from=<index>`) keeps a copy on
  disk; devices cache their own copy too, add the mirror's newer part, then RPC's newest events, and check the result
  against the pool (`src/core/walletRunner.ts` `checkAgainstPool`).

## Stellar CLI (live scripts)

- `stellar contract invoke` simulates, signs with a key-store identity and submits. Secrets stay in the CLI's key
  store; scripts only pass identity names.
- **Reading the outcome (observed 2026-12-22):** the CLI always prints `Simulating transaction…` first, so "simulat" in
  the output says nothing. A refusal before sending prints `transaction simulation failed: HostError: Error(Contract,
  #N)` and no `Sending transaction` line: nothing was sent (FAILED). After `Sending transaction…`, any error (we saw
  `transaction submission failed: No status yet: RequestTimeout`; that cash out had not landed) is UNKNOWN. The relayer
  then checks the spend's first nullifier with `is_spent`: spent means CONFIRMED. A refusal is also checked, because a
  retry of a spend that already landed is refused with "already spent". `src/relayer/transact.ts` `classifyCli`, tests
  in `test/relayer-classify.test.ts`. An earlier version reported every unclear result as FAILED; fixed.
- **Read-only pool calls** (`get_root`, `is_known_root`, `is_spent`) work by simulation with a random, unfunded source
  account: nothing is signed or sent. **(observed)**

## Relayer and history routes with more than one pool (ours, 2026-12-26)

- `POST /relayer/transact` takes an optional `pool`. Absent means the first (XLM) pool; a pool the server does not
  serve is refused with 400 and nothing is sent. Naming the wrong pool cannot move money: the external-data hash in
  the proof includes the pool and token, so the other pool's check refuses it.
- `GET /pool/history?from=N&pool=C…` reads that pool's history copy; without `pool`, the XLM pool's. An unknown pool
  answers 404.
- The daily deposit budget is kept per pool, in that pool's units, and released the same way as before when nothing
  was spent.

## Unknown addresses (ours, 2026-12-26)

- A path with no file behind it answers 404. When the request asks for HTML (`Accept: text/html`) and the path has
  no file extension, the body is the app's own not-found page (`dist/404.html`, same CSP); scripts, files, API-style
  calls and any path that tries to leave the app get the JSON `{"error":"not found"}` as before.
- Inside the app, everything after `#` that is not one of its pages shows a "This link does not work" page, and a
  wallet id this browser does not hold shows "Not on this device"; neither falls back to the landing page.

## Network limits the code relies on (testnet, `stellar network settings`, 2026-12-26)

- `tx_max_contract_events_size_bytes` = 16,384: the largest note box a history copy accepts
  (`MAX_OUTPUT_HEX` in `src/core/historyCodec.ts`). A larger limit after a network upgrade would let someone post a
  bigger box, and the saved copy would then fail to load (logged; the server starts from empty). Re-check this
  constant when the network is upgraded.
- `tx_max_size_bytes` = 132,096 and `fee_contract_events1_kb` = 2,500: a payment with two 1,680-byte notes stays well
  inside both (under 4 KB of events, about 0.001 XLM extra).

## Relay (ours)

- Write-once slots: writing identical bytes to a filled slot returns 200; different bytes return 409. Devices seal
  every write afresh (a new random nonce), so a device's own retry is never byte-identical: it gets 409 if the first
  write had landed. 409 alone therefore does not prove another device wrote the slot.
- Reads are append-only lists with a cursor, so a client that missed a response re-reads from its last cursor.
- Every client call (headers and body) gives up after 30 s (`src/core/relayClient.ts`), so a relay that stops
  answering, or sends headers and then stalls, cannot freeze a device. A timed-out read failed; a timed-out write is
  UNKNOWN (it may have landed), and the next read shows which.
- An approval commitment whose write timed out is reconciled, not dropped: if the relay doesn't show it, the device
  sends the same commitment again; if a resend gets 409, the device reads the slot and keeps its nonces when it holds
  this device's own commitment (`publishCommit` in `src/core/walletRunner.ts`, `test/commit-retry.test.ts`). Only a
  different commitment in the slot means another tab of this seat committed first, and then the nonces are deleted.

## Testnet fees (observed 2026-12-22)

Measured with `scripts/tx-cost.mjs` and simulated `stellar contract extend` calls (nothing sent).

- Instructions are cheap: a `transact` (Groth16 verify, Poseidon2 tree update) used 67M instructions and its
  non-refundable fee was about 0.
- **Rent dominates.** Each of the first two `transact` calls was charged ~870 XLM, all of it rent: the pool's
  `extend_instance` (instance + 44 KB code) and `extend_persistent(State)` add a day each call until the 30-day
  target (`soroban-utils::ttl::LIFETIME_LEDGERS`).
- Cost of one more day of life: pool code 888 XLM, verifier code 116, State 15, instance 4. Topping up to 30 days:
  pool code 18,967, verifier 2,461, State 302, instance 84.
- Uploading code costs about 0.12 XLM per byte (pool 44 KB ≈ 5,200 XLM including its first lifetime).
- Archived entries can be restored by anyone later, and transaction hashes stay readable on explorers either way.

## Rent, archival and restore (observed 2026-12-22, testnet)

- Contract instance and code entries have a `liveUntilLedgerSeq`. Read with `getContractData` (instance) and
  `getLedgerEntries` with a ContractCode key (`src/server/lifetime.ts`). The pool, its code and the ASP contracts
  were live until ledger ~6,505,800 (≈ Dec 29); the verifier until ~6,904,900.
- `stellar contract extend --ledgers-to-extend N` sets the lifetime to *now + N*, not current + N. Simulated cost for
  the pool code on 2026-12-22: ~1,360 test XLM per day added. Paid on 2026-12-26 (`keep-alive.sh 14 --send`, the
  pools and the verifier from ~3 to 14 days): 4.25 test XLM over five transactions, 3.99 of it the shared pool code.
  Testnet rent prices move; trust the script's dry run over either figure.
- With policy flags 0, `transact` never reads the ASP contracts (pool.rs step 6), so they may expire.
- An archived entry is restored, not lost. The SDK contract client restores automatically when a method is called
  with `{ restore: true }` and a signer (the hosted relayer does this).
- The contract client returns a `Result<bool, Error>` read (e.g. `is_spent`) as `{ value: true }`, not `true`
  (observed). `readBool` unwraps it; anything else counts as "could not tell".

## Fees seen on pool v2 (testnet, 2026-12-22)

The fee depends on which storage entries a transaction writes and renews, not on how it is sent: deposits sent
through the CLI cost 10.0 and 43.7 XLM, and one sent through the SDK gateway (signed by the CLI) cost 9.0 XLM
(`27773788…edc2`, ledger 6387128). Earlier payments cost ~126–158 XLM; those included a renewal of the verifier's
code. Budget the relayer for the high end.

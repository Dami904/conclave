# Limitations

What Conclave does not do yet, said plainly.

- **Testnet only and unaudited.** Our circuit change, the pool contracts, the signing library and the relay have had no
  independent review.
- **Proof keys from a one-machine ceremony.** The proving-key ceremony has run (`docs/CEREMONY.md`): phase 1 is the
  public Perpetual Powers of Tau (80 contributors), but phase 2's two contributions were both made on the one builder's
  machine, then sealed with a Stellar ledger beacon. Whoever controlled that machine could forge proofs. Anyone can add
  a contribution later; that makes a new key and needs a new verifier. The live testnet pool (deployed 2026-12-26)
  uses this key; the earlier pools, with the development key, are left as they were.
- **Post-quantum, except the proof.** Everything off the chain and the payment notes on it are hybrid post-quantum;
  the Groth16 proof and the group signature inside it are not (no post-quantum proof system can be checked on Stellar
  yet). See "Post-quantum cryptography" below.
- **What stays public.** Deposits and cash-outs show their amount and the Stellar account involved. Only payments made
  inside the pool hide amount and recipient.
- **Small crowd.** A new pool has few users, so timing and matching amounts can hint at who paid whom.
- **Recipients must use Conclave** to be paid privately. Paying an ordinary Stellar address is a public cash-out.
- **Changing members** means making a new wallet and moving the money privately. The old members keep the view key,
  so they can still see the old wallet's history.
- **History retention.** Stellar RPC keeps events for about 7 days; older notes need our stored copy of the pool's history.
- **One payment at a time** per wallet, open for 1, 6 (the default) or 24 hours, as the proposer picks. A batch of up to
  five runs as one payment after another.

## Post-quantum cryptography (added 2026-12-26)

- **Hybrid, not pure.** Key exchange is X25519 + ML-KEM-1024 and signatures are Ed25519 + ML-DSA-87; an attacker needs
  both halves. The post-quantum code is `@noble/post-quantum` 0.7.1; we rely on its tests, not an audit of our own.
- **The proof and the group signature are not post-quantum.** Groth16 on BN254 and FROST on Baby Jubjub are what
  Stellar's contracts can check today. A future break of either would allow forged payments, though not reading old ones.
- **No seed phrase to migrate with.** As reported on 23 Dec 2026
  ([crypto.news](https://crypto.news/zcash-foundation-frost-wallets-post-quantum-upgrade/)), the Zcash Foundation told
  FROST multisig users to stop new deployments and move funds out, because Zcash's first post-quantum upgrade recovers
  funds from seed phrases and a jointly made FROST key has none. Conclave's key is made the same way, so the same applies to any future post-quantum
  pool: the way out is to move everything to a new wallet ("Change who is in this wallet"), which needs the usual
  approvals while the old pool still accepts payments. Moving was tested live on 29 Dec 2026.
- **Stellar accounts are Ed25519** for everyone on the network.
- **Bigger everything.** A note on the chain is 1680 bytes (was 112). A payment's events stay far under Stellar's
  16 KB per-transaction limit, and on testnet (Dec 2026) the extra event fee is about 0.001 XLM. A receive address
  is about 2.1 KB and its QR code is dense. Relay documents are padded to 8 KB (most) or 32 KB (seat claims, batch
  plans); the relay's 64 KB limit means a document can hold at most about 32 KB of text, which a test checks for the
  largest ones Conclave writes. Signature checks are slower in JavaScript: they run in small groups so the page stays
  responsive, each is checked once per page, and the inbox keeps its sessions between polls. A link longer than a QR code
  holds (a long note full of special characters) shows the link only.
- **No old formats.** `conclave1.…` addresses and documents sealed before this change are refused. On testnet this was
  a clean break: the new pool starts with post-quantum notes only.
- **The connection to the host** is TLS as your browser and the host agree it; current Chrome and Firefox already use a
  hybrid post-quantum key exchange where the host supports it. Conclave does not control this.

## Wallet setup (added 2026-12-22)

- Each device keeps its key share in the browser's localStorage, sealed by the device lock (see "Device lock" below).
  Anything that can run script on the page while it is unlocked (a malicious extension, a tampered build) can still
  read it. Testnet demo only.
- Anyone holding the invite link can occupy a free seat or a document slot before a member does. They cannot
  obtain key shares unnoticed (the code check stops setup), but they can stop setup from finishing. The fix is the
  same as for a wrong code: make a new wallet and share the link privately.
- The relay keeps each wallet's sealed documents in one JSON file on the server's disk (`.dev-relay/` in development,
  `DATA_DIR` when hosted). Losing that disk loses setups in progress and approvals not yet sent; money already in the
  pool is not affected (each device can rebuild its notes from the chain and the history copy).

## Play alone (added 2026-12-22)

- "Try it alone" runs all three members of a 2-of-3 wallet in one browser tab, so one person can try the whole flow.
  The setup is the real one through the relay (seat claims, DKG, code check), but the code check is automatic because
  every device is the same browser.
- **That browser holds every key share, so it can spend alone.** The app says so on the home screen and on a banner in
  the wallet. Spending still needs two different members' approvals and signature shares (one approval is never
  enough, tested), but all of them come from the same browser. Use it only for trying Conclave on testnet.
- Proposals in a demo wallet always come from the first member; the others approve from buttons on each proposal.
- **A demo wallet on a device without a lock is stored unencrypted.** Creating or joining a team wallet requires the
  device lock first; "Try it alone" does not, and its entry holds all three members' shares, so one read of that
  storage gives the whole threshold (testnet only). Once the device is locked, demo wallets are sealed too.

## Device lock (added 2026-12-23)

- Every wallet entry and the address book are sealed with a random data key (XChaCha20-Poly1305, the storage key as
  associated data). The data key is wrapped by a passkey (WebAuthn PRF, through HKDF) and/or a passphrase (Argon2id,
  19 MiB, 2 passes, at least 10 characters) and lives only in the tab's memory once unlocked.
- **An unlocked tab is not protected.** Script running in the page (an extension, a tampered build) can read the data
  key or the shares while the tab is open. The lock protects a closed browser and a copied profile.
- A passphrase-only lock can be guessed offline by anyone who copies the browser profile; Argon2id slows that down but
  a weak passphrase still falls. Prefer a passkey.
- Passkeys need a browser and authenticator with the PRF extension (recent Chrome, Edge, Safari and most platform
  authenticators). Without it the app offers the passphrase only. The passkey path has been checked in unit tests with
  a stand-in; live checks used the passphrase.
- Forgetting the passphrase and losing the passkey loses this device's shares; teammates can repair them (below).

## Repairing a lost device (added 2026-12-23)

- Teammates rebuild a lost member's exact share on a new device (Laing–Stinson repairable threshold scheme,
  `src/core/repair.ts`): any `t` other members each split a share-weighted value into parts sealed to each other, and
  send the sums sealed to the new device, which checks the result against that member's public key share. No helper
  learns the share or anyone else's.
- **It needs `t` members other than the lost one.** A 2-of-2 wallet cannot repair a member (`n - 1 < t`); with
  2-of-3, both others must help.
- **Approval is a human check.** The new device shows a twelve-digit code (from the wallet, the seat and its new keys);
  approvers must compare it with the person by phone or in person. Approving an impostor's request gives them that
  member's share, which is one approval, not the wallet. Two open requests for one seat are shown as a conflict and
  cannot be approved. The new device can withdraw its own ("Start over", signed with that request's key), and members
  can mark a request "not theirs": once `n - t` members have, it can never be approved and stops counting. Anyone
  holding a repair or invite link can post a request, so a stranger can delay a repair (not take it over), and
  `n - t` members acting together can block one.
- If help stalls (a helper never opens the wallet, or their part does not open), the new device can ask again with
  new keys after a while; members then approve again.
- After `t` approvals every device accepts the seat's new signing key and refuses the old device's later documents
  (`test/repair-flow.test.ts`). The old device still holds a working share: if it was stolen rather than lost, the
  thief holds one approval's worth. To take it away, make a new wallet and move the money.
- Helpers do their part only while the wallet is open on their device, so a repair finishes when every helper has
  opened it after approving; both sides show whom it is waiting for. A helper that cannot do its part (for example a
  teammate's part that does not open) says so on the Members page instead of stopping the wallet.
- Anyone holding the wallet link can squat a repair slot on the relay before its writer; devices detect this and say
  so ("start over"), but cannot clear it.

## Backup files (added 2026-12-23)

- Optional, per wallet, from the Security page: the wallet secret and this device's setup state, sealed with its own
  passphrase (Argon2id, 64 MiB, 3 passes). One-time signing values are never included.
- A backup file can be attacked offline; its strength is its passphrase's.
- A backup made before its seat was repaired carries the retired device key; the team refuses what a device restored
  from it writes. Make a new backup after a repair.
- **Restore only when the original device is gone.** Two live devices on one seat use the same slots on the relay and
  get in each other's way; restoring does not retire the old one. Repair is the main way back.

## Approvals (added 2026-12-23)

- A quiet member delays a payment by about 10 minutes per stand-in round; after 5 rounds it waits until it expires
  (1 to 24 hours). Another member must have approved to stand in.
- One tab per wallet signs, using the browser's Web Locks. A browser without Web Locks (very old ones) lets every
  open tab sign; the relay's write-once slots then keep the first share per seat, but two tabs could each use up nonces.
- "Waiting for seat N" is measured on each device's own clock, so devices may open a round at slightly different
  times; the relay's write-once slot keeps one.

## Calling a payment off (added 2026-12-23)

- **A cancel coordinates honest devices; it is not a lock.** It is a relay document
  (`spend/<id>/cancel/<seat>/<tag>`) that counts once the proposer, or `threshold` members, wrote one. Devices that see
  it stop approving, signing and sending, and forget their nonces for it. Nothing on chain stops the payment: members
  who already hold enough signature shares (or a device that ignores the cancel, or a relay that withholds it) can
  still send it until it expires (1 to 24 hours). Only expiry is a hard stop.
- **A cancel never hides a send that may have happened.** Before each submit the sender writes an attempt record
  (`spend/<id>/attempt/<seat>/<tag>`) and looks for a cancel one last time. Once an attempt exists, the payment cannot
  be called off; if a cancel arrives anyway, devices check the pool and show it as carried out if it landed, or wait
  until it expires. A hostile approver can write an attempt record to keep a payment from being called off (a stall
  of at most the payment's open time, the same as not approving).
- **Propose again** builds a new proposal from the old one's details; it needs fresh approvals.

## Approvals inbox (added 2026-12-23)

- **Rows are claims, not checks.** The inbox reads each saved wallet's relay documents without the pool: kind, amount,
  recipient and note are the proposer's text (cut to 200 and 280 characters). Only opening the payment runs this
  device's full check (`checkProposal`), and approving happens there, never from the inbox.
- "Sent" hides a row only when the proposer or an approver said so, as on the wallet page.

## Payment requests and QR codes (added 2026-12-24)

- A request link (`#pay=<receive address>&amount=&note=`) keeps everything after `#`, so it never reaches a server,
  but anyone who sees the link or its QR code sees the receive address, the amount and the note.
- Opening one only fills in a proposal: the payer's team still approves it as usual. Nothing checks that the person
  who sent the link owns the address.

## Team messages (added 2026-12-24)

- Messages are sealed for the wallet, so the relay sees only sealed bytes, but **every member can read them**, and
  anyone holding the wallet secret (an invite link) could read and post. They are a team room, not private notes.
- The relay sees how many messages there are, their sizes and when they are sent. The time shown is the sender's own
  clock.
- A message signed with a seat's key from before a repair is shown with a warning: if the old device was lost or
  stolen, its holder can keep posting that way. There is no cut-off yet.
- Messages fill extra relay mailboxes (a new room when one is full), so they use relay disk; see the relay's limits
  below. A resend after a timeout may show a message twice.

## Direct chats (added 2026-12-24)

- A chat link gives its two seats to whoever opens it first: send it privately. A third person with the link cannot
  join or post once both seats are taken, but can see message counts and timing.
- Names are what each person typed. Nothing proves who is behind a name; check another way if it matters.
- Chats are kept on the device, sealed by the device lock. Losing every device loses the chat; there is no repair for
  chats.

## Shared address book (added 2026-12-24)

- Optional: entries any member adds go into the wallet's sealed documents, so every member sees them. Each device's
  own book stays private. Any member can rename or remove a shared entry; the latest change wins.
- At most 200 entries and 300 changes in all, so the book never crowds out payments in the wallet's mailbox.

## Batch payments (added 2026-12-24)

- A batch (2 to 5 payments) is approved once. Only the planner's device proposes its steps, one after another, so a
  batch moves only while the planner has the wallet open. Each step is checked and FROST-signed as its own payment.
  Members who approved the batch approve a step by themselves only if it matches the list exactly.
- Steps are separate transactions: someone watching the pool sees several spends in a row, and a batch can stop
  halfway (money short, called off, expired after about 3 days). Steps already sent stay sent.
- Approving a batch is approving every payment in it. Read the whole list.

## Build fingerprint and installing (added 2026-12-24)

- The footer and Help show the build's fingerprint (a sha256 over the app's own files, from `dist/build.json`; the
  circuit files are left out of it so a front end whose circuit files come from the backend, as on Vercel, shows the
  same fingerprint as a full build). Leaving them out is safe because the browser checks every circuit file it loads
  (the proving key, the circuit and the two helper circuits) against sha256 values in `deployments/testnet.json`,
  which is part of the fingerprinted app, and a production build refuses one that does not match.
  `scripts/check-site.mjs` still fetches and compares every file, circuit files included. The site reports the fingerprint about itself, so on its own it proves nothing; `scripts/check-site.mjs` compares a site with a build you
  made from the source, at the moment you run it. The page could change on the next visit. It checks the files your
  build has; extra files on the site and the response headers (the CSP among them) are not checked.
- Builds are reproducible on Linux: on 2026-12-27 CI's three builds (Node 24) and Vercel's build (Node 26) of the same
  commit gave the same fingerprint. A build on Windows gives a different one (the same on any Windows folder), so
  check a site from a Linux build: CI's log prints it ("web: build ..."), or build in WSL or Docker.
- The app can be installed from the browser (web manifest), but there is no service worker: it does not work offline,
  on purpose, so every visit loads code from the server rather than a kept copy.

## Faster proofs (added 2026-12-24)

- The circuit files (13.5 MB) are downloaded once and kept in the browser's Cache Storage, checked against the
  deployed proving key's sha256, and loaded as soon as a payment can be signed. A proof itself still takes as long.
- Cross-origin isolation (COEP) is not turned on: snarkjs's helper threads do not use shared memory, so it would not
  make proofs faster.

## XLM and USDC pools (added 2026-12-26)

- **A wallet holds one asset**, fixed when it is made (older wallets are XLM). To move value between XLM and USDC, a
  team cashes out of one pool and adds to the other, and both steps are public.
- **Addresses carry their asset.** XLM addresses keep their earlier form; USDC addresses read `conclave2.usdc.…`.
  Every member's device refuses a payment to an address for the other asset. A wallet built before this check, or
  an app that skips it, could still send a note into the wrong pool, where the recipient's wallet does not look; the
  note is not lost (the recipient's keys can spend it there), but no screen shows it.
- **USDC deposits are paid by the relayer** from its own test USDC, which someone has to get from Circle's testnet
  faucet (the relayer account needs a USDC trustline first). The daily faucet budget is per pool, so a used-up XLM
  budget does not stop USDC deposits, and the other way round.
- **`/health` shows the relayer's XLM balance only.** When its test USDC runs out, USDC deposits fail with the
  pool's refusal, and nothing warns beforehand. A cash-out to an account with no USDC trustline is likewise refused
  (the form says so).
- **The USDC token is Circle's testnet USDC** (issuer `GBBD47IF…FLA5`). If Circle freezes the relayer's or the pool's
  balance, that pool stops; the XLM pool does not depend on it.

## Hosted server (added 2026-12-22)

- **One process, one disk.** The relay, the history copy and the relayer run together; there is no second instance
  and no backup of `DATA_DIR`.
- **Rate limits live in memory** (12 spends per visitor per hour, 400 per day overall, 500 test XLM, or 500 test
  USDC, of deposits a day per pool) and reset when the server restarts. Visitors are told apart by IP address (behind `TRUST_PROXY` proxies, the
  address the proxy saw), which a determined visitor can still change. With the front end on Vercel, the backend's own
  address refuses callers that do not carry the site's secret header (`PROXY_SECRET`), so it cannot be used to pick the
  address the server sees. If `PROXY_SECRET` is left unset on the backend, that bypass is open again and only the
  daily budgets hold.
- **The relay's own limits have not been load-tested.** It caps document sizes and refuses writes to slots already
  taken, but a visitor could still create many wallets, chat rooms or direct chats and fill the disk.
- **The relayer pays every fee** (9 to ~160 test XLM a transaction) and funds faucet deposits from its own test XLM.
  When it runs out, nothing can be sent until it is topped up; `/health` shows its balance.
- **Contract rent.** The pool stays live only while its rent is paid (`scripts/keep-alive.sh`; testnet prices move, from ~1,360 test XLM a day priced on 2026-12-22 to 4.25 test XLM for 14 days paid on 2026-12-26).
  If it lapses, payments fail until the pool is restored; the hosted relayer restores it automatically before its
  next payment, if it has the test XLM to pay for that.
- **The proving key is served from the backend** (13.5 MB, checked against its recorded sha256 at start, as are the
  circuit and helper circuits). The page and the circuit files may come from different hosts (Vercel and the backend);
  the browser checks the circuit files' hashes, but whoever serves the page can still serve altered code (see the
  build fingerprint).

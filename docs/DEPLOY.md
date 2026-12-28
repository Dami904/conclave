# Deploying Conclave (testnet)

One Node process serves everything: the built app, the relay (`/v1`), the pool history copy (`/pool/history`),
the circuit files (`/artifacts`, allowlisted), the relayer (`/relayer`) and `/health`.

## Build (on the machine that holds the proving key)

The proving key (`build/keys/group_tx_2_2.zkey`, 13.5 MB) must be the one the deployed verifier was made from. It is
never committed and cannot be remade on a host (a new key gives proofs the pool refuses). Its sha256 is recorded in
`deployments/testnet.json` (`provingKeySha256`), and the server refuses to start with any other file.

A new proving key (after the ceremony in CONTRIBUTING.md) needs a new verifier, so a new pool:

1. Copy `build/ceremony/group_tx_2_2_final.zkey` to `build/keys/group_tx_2_2.zkey` and
   `build/ceremony/group_tx_2_2_vk.json` to `build/keys/group_tx_2_2_vk.json` (what `scripts/deploy-testnet.sh` reads).
2. Deploy the verifier and pools with `pnpm deploy:testnet` (spends test XLM). It rewrites `deployments/testnet.json`,
   including `verificationKeySha256` and `provingKeySha256` for the new files.
3. Rebuild and restart the server below. Money in the old pool stays there; members cash it out from the old build.

```sh
pnpm install
pnpm build          # dist/, including dist/artifacts (circuit wasm + proving key)
pnpm build:server   # dist-server/main.js
```

## Run

```sh
DATA_DIR=/data PORT=8080 node dist-server/main.js        # or: docker build -t conclave . && docker run -p 8080:8080 -v conclave-data:/data conclave
```

| Variable | Meaning |
|---|---|
| `PORT` | default 8080 |
| `DATA_DIR` | relay documents and the pool history copy; **must persist** across restarts and deploys (a volume). The image starts as root only to give this directory to the unprivileged `node` user (`scripts/docker-start.mjs`), since hosts such as Railway mount volumes owned by root, then runs the server as `node` |
| `RELAYER_SECRET` | secret key of the relayer account (testnet), set as a secret in the host's settings, never in a file. Without it the app is read-only: wallets open, nothing can be sent. On Railway, set it on the service itself; a project Shared Variable is not seen until the service references it as `${{shared.RELAYER_SECRET}}`. `/health` shows `"relayer": true` once it is read |
| `PROXY_SECRET` | behind Vercel: the same value as on Vercel. Only requests carrying it, and the container's own loopback health check, are served; the rest get 403, logged at most once a minute. A host's own HTTP health check (such as Railway's health check path) comes from outside and is refused too: leave it off. The server will not start with a malformed value (a stray space or newline). Unset: callers on any address are served |
| `PROXY_SECRET_PREVIOUS` | only while changing the secret: the old value, still accepted (see below) |
| `TRUST_PROXY=N` | the number of proxies in front of the server (usually 1 on a host). The visitor address is the Nth `X-Forwarded-For` entry from the right; entries further left are whatever the client sent. Unset: the socket address |

The relayer account pays every transaction's fee (~130–160 test XLM each on testnet) and receives deposits before
they enter the pool. Use an account made for this only, never the pool admin: it holds no power over the pool
(see `docs/THREAT_MODEL.md`). Limits: 12 spends per visitor per hour, 400 per day overall (`src/server/app.ts`).

## Front end on Vercel (optional)

The page can also be served from Vercel, with this server as its backend. On Vercel (`VERCEL=1`) `pnpm build` leaves
out the circuit files and writes `.vercel/output` (`scripts/vercel-output.mjs`): the static app, the same security
headers this server sends, and routes that forward `/v1/`, `/pool/history`, `/relayer/`, `/health` and `/artifacts/`
to the backend. The browser only talks to the Vercel address, so the CSP's `connect-src 'self'` still holds.

| Vercel setting | Value |
|---|---|
| `CONCLAVE_BACKEND_URL` | the backend's bare https origin, such as `https://conclave.up.railway.app`; the build stops without it |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1`, so Vercel uses the pnpm version in `package.json` |
| `PROXY_SECRET` | a random value of 32+ letters, digits, `-` or `_` (`openssl rand -hex 32`), **the same on the backend**. The build writes it into the routing config, which is never served; Vercel adds it as `x-conclave-proxy` to every request it forwards, and the backend refuses any other caller with 403 (its own loopback health check aside), so its own address cannot be used to dodge the per-visitor limits. The build stops without it |

Build and install commands come from `vercel.json`. Behind Vercel the backend sees two proxies (Vercel, then its own
host), so set `TRUST_PROXY=2` on the backend. The fingerprint is the same as a full build's: it covers the app's own
files, and `scripts/check-site.mjs` checks the circuit files, which come from the backend, one by one.

After a deploy, `pnpm check:proxy <site> <backend>` checks that the site's backend paths answer and the backend's own
address refuses direct callers.

**The secret.** It is written into the Vercel build's routing config (Vercel does not expand `$VARIABLES` in header
rules), which is never served but can be read by anyone with access to the Vercel project; treat that access as access
to the secret. The backend trusts loopback callers, so do not put a proxy on the backend's own host. To change the
secret without an outage: on the backend set the new value as `PROXY_SECRET` and the old one as
`PROXY_SECRET_PREVIOUS`; then set the new value on Vercel and redeploy the site; run `pnpm check:proxy`; then remove
`PROXY_SECRET_PREVIOUS`.

## Check

- `GET /health`: `relayer: true` once the key is set; `soonestExpiryDays` for the pool and verifier.
- `GET /relayer/info`: the relayer address.
- Open the app, "Play alone", add funds: the deposit's tx hash appears on stellar.expert.

## USDC pool

`USDC=1 pnpm deploy:testnet` adds a second pool for Circle's testnet USDC (issuer `GBBD47IF…FLA5`), on the same
verifier and policy contracts as the XLM pool. Like every step of the script it is resumable: a saved USDC pool is
reused while it was made with today's verifier and the same token (`POOL_USDC_FOR` in `deployments/testnet.state`).

- Only once the USDC pool exists does `deployments/testnet.json` get a `pools` list. The app offers "The wallet holds:
  USDC" only when that list names a USDC pool, so before the deploy nobody can make a USDC wallet.
- The relayer pays USDC deposits from its own test USDC. Before they work, `conclave-relayer` needs a USDC trustline
  (`stellar tx new change-trust --line USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --source
  conclave-relayer --network testnet`) and test USDC from Circle's faucet (faucet.circle.com, Stellar testnet).
- `pnpm live:first-payment:usdc` then checks the USDC pool end to end, as `live:first-payment` does for XLM.
- A later deploy with a new verifier (a new ceremony contribution) and without `USDC=1` drops the USDC pool from the
  record; run it with `USDC=1` again to make a USDC pool for the new verifier.

## Keep the pool alive

Contract instances and code are rented, and testnet prices move: on 2026-12-22 the simulation priced the 44 KB pool
code at ~1,360 test XLM a day; on 2026-12-26 extending both pools and the verifier to 14 days cost 4.25 test XLM. The
dry run below prints today's price. When `/health` shows `soonestExpiryDays` under 3 (the server also logs an error), extend:

```sh
PAYER=conclave-deployer-2 pnpm live:keep-alive 14          # prices only (simulated)
PAYER=conclave-deployer-2 pnpm live:keep-alive 14 --send   # extends to 14 days from now
```

If it does expire, nothing is lost: archived entries are restored, not recreated. A relayer with a key restores the
pool automatically before its next payment (SDK `restore: true`), paying the restore fee itself.

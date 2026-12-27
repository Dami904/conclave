# Working on Conclave

## Setup

```sh
pnpm install
# Circuits (needed by most tests): circom 2.2.3
cargo install --locked --git https://github.com/iden3/circom --tag v2.2.3 circom
pnpm circuits:build
pnpm circuits:keys:dev      # a throwaway development proving key, made on this machine
```

| Command | Needs | What it does |
|---|---|---|
| `pnpm lint` / `pnpm typecheck` | nothing | Biome lint, TypeScript |
| `pnpm guardrails` | git | the rules below, checked on every file a commit would contain |
| `pnpm test` | the circuit build | unit and proof tests: no secrets and no network at test time (a few minutes: real proofs). Getting the circuit build needs network once (installing circom) and Rust, plus some minutes for the dev keys |
| `pnpm e2e` | `pnpm build`; Playwright's Chromium (`pnpm exec playwright install chromium`, a download) or, locally, `E2E_CHANNEL=chrome` for the installed Chrome | browser tests of the built app against an in-memory relay (`e2e/server.ts`): no testnet, no secrets |
| `node scripts/check-site.mjs <url>` | `pnpm build`; network | fetches every file of a running site and compares it with your build (`dist/build.json`) |
| `pnpm contracts:test` | Rust (`contracts/rust-toolchain.toml`), the circuit build | contract tests |
| `pnpm build`, `pnpm build:server` | the circuit build | the app (Next.js static export into dist/, with its inline-script hashes for the CSP) and the hosted server |
| `VERCEL=1 CONCLAVE_BACKEND_URL=https://… pnpm build` | nothing beyond the repo | the Vercel build (`vercel.json`, `scripts/vercel-output.mjs`): the app plus routes that forward the backend paths; see `docs/DEPLOY.md`, "Front end on Vercel" |
| `pnpm dev` | the Stellar CLI with a funded `conclave-relayer` testnet identity | the app (Next.js, http://localhost:3000) plus a dev backend on :8787 (relay, relayer, history copy, circuits) against testnet |
| `pnpm ceremony phase1\|init\|contribute\|beacon\|verify` | the circuit build; the 2^15 phase-1 file (see below); network only for `beacon` (testnet Horizon) | the proving-key ceremony: writes `build/ceremony/` (git-ignored) and the public record `docs/CEREMONY.md` |
| `pnpm live:*`, `pnpm deploy:testnet` | Stellar CLI identities with test XLM | testnet checks and deploys: **they spend test XLM**, CI never runs them |
| `USDC=1 pnpm deploy:testnet`, `pnpm live:first-payment:usdc` | as above, plus a USDC trustline and test USDC on `conclave-relayer` (see `docs/DEPLOY.md`) | adds a USDC pool on the same verifier, and runs the live first payment against it: **they spend test XLM and test USDC**, CI never runs them |

## Rules (enforced by `pnpm guardrails` where possible)

- **Testnet only.** Nothing deploys to or points at mainnet.
- **No key material in the repo:** no `.env*`, `.ptau`, `.zkey`, key shares or Stellar CLI identities. Secret keys
  stay in the Stellar CLI's store or the host's secret settings.
- **The relayer's key is read in one place**, `src/server/main.ts`, from `RELAYER_SECRET`.
- **A guard against losing money gets a test that fails when the guard is removed** (try it once).
- **External calls report three outcomes**: confirmed, failed (certain nothing applied), unknown (anything else).
  See `docs/API_NOTES.md`.
- **Vendored code** keeps its licence and `UPSTREAM_COMMIT`; our changes to it are listed (`contracts/CONCLAVE_CHANGES.md`).
- pnpm only.
- **No raster pictures.** The logo, member seals and wallet badges are inline SVG, coloured by CSS classes.
  `test/licences.test.ts` fails if any image file other than `web/public/icon.svg` appears in `web/public/`, and
  Biome's `noImgElement` stays on.

## The deployed proving key

The live testnet verifier (deployed 2026-12-26) was made from the ceremony key (`docs/CEREMONY.md`), kept off the
repo like any key. Its sha256 is in `deployments/testnet.json` (`provingKeySha256`), and the hosted server refuses any
other. Rebuilding the hosted app needs that file; a fresh `pnpm circuits:keys:dev` key works for tests and local runs,
not against the deployed pool. Earlier pools, left in place, still use the development key they were made with.

## Running the ceremony

Development keys (`pnpm circuits:keys:dev`) come from a setup run on one machine. `scripts/ceremony.mjs` makes a
ceremony key instead, which anyone can add a contribution to. One ceremony has run (2026-12-25): `docs/CEREMONY.md` is its
public record. Its two phase-2 contributions came from one machine, so more independent contributions make it stronger
(each one means a new key and a new verifier).

1. `pnpm ceremony phase1 <path to the .ptau>`: copies the file to `build/ceremony/ppot_0080_15.ptau` and checks it
   against the blake2b hash pinned in `scripts/ceremony-lib.mjs`. The file is the Perpetual Powers of Tau 2^15 file
   from Privacy & Scaling Explorations, about 36 MB, at the URL in that script; download it yourself. PSE publishes no
   hash for it, so the pinned one is from our own download. A full `snarkjs powersoftau verify` of it was not
   finished (it takes many hours); you can run it yourself.
2. `pnpm ceremony init`: starts phase 2 for the circuit (`build/circuits/group_tx_2_2.r1cs`).
3. Each contributor, in turn, on their own machine: `pnpm ceremony contribute "<name>"`, then passes the newest
   `build/ceremony/group_tx_2_2_<n>.zkey` and `state.json` to the next person. The randomness goes to snarkjs on
   standard input and is never written down. At least two contributions are needed; the key is safe if any one
   contributor threw their randomness away.
4. `pnpm ceremony beacon <ledger sequence>`: seals it with the hash of that testnet ledger, which must close after the last contribution.
5. `pnpm ceremony verify`: anyone can recheck every step against the circuit and the phase-1 file.

Putting the result into use is a deployment (see `docs/DEPLOY.md`, "A new proving key").

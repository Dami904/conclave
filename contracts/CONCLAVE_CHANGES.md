# Changes from upstream

These contracts are copied from Stellar Private Payments (Nethermind, Apache-2.0) at the commit in
`../circuits/vendor/spp/UPSTREAM_COMMIT`. Changes:

1. `pool`: a spend carries `expiry`, the last ledger at which it may be applied. The pool refuses it after that ledger
   (`SpendExpired`, error 26) and passes it to the verifier as the fourth public input, matching Conclave's circuit.
   The pool's own tests set it to `u32::MAX`.
2. `circom-groth16-verifier`: the per-network key features and the prover-based tests are removed. The verification
   key always comes from `VERIFIER_VK_JSON` (Conclave's circuit key).
3. Workspace: only the contracts Conclave deploys, with upstream's build settings.

## Payments no longer extend the pool's instance and code (2026-12-22)

`transact` called `soroban_utils::extend_instance`, which extends the instance *and* the contract code by up to a
day per call. On testnet that day of rent on the 44 KB pool code cost ~900 XLM per payment (measured; see
`docs/API_NOTES.md`). The call is removed; the operator extends the instance and code with `scripts/keep-alive.sh`
when the pool must stay up. The tree entry (`State`) still renews itself on each insertion (~15 XLM per day at
most). Test: `conclave_a_payment_leaves_the_instance_and_code_lifetime_alone` (fails with the call restored).

Safety: persistent entries are archived, never deleted, so a spent nullifier can never read as unspent; an
archived pool is restored before use, by anyone willing to pay its rent.

## Unused test helper removed (2026-12-22)

`circom-groth16-verifier`: `verification_key_from_bytes` (`#[cfg(test)]`) had no caller after change 2 and failed
`clippy -D warnings`. Removed; the contract's WASM is unchanged (test-only code). `pool/src/test.rs` was run through
`cargo fmt`. The remaining clippy warning on Windows (unused imports in `circuit-keys`, used only under
`#[cfg(unix)]`) is upstream code and does not occur on Linux CI.

## Licences of what the hosted app ships

Upstream's `circuits/vendor/spp/LICENSE-NOTES.md` calls circomlib LGPLv3; the circomlib 2.0.5 package we compile
against declares GPL-3.0, as do snarkjs, ffjavascript and wasmcurves, which run in the browser. The app therefore
ships `web/public/licenses/` (served at `/licenses/NOTICES.txt`) with the GPL-3.0 text and offers the combined work
under GPL-3.0, source = this repository.

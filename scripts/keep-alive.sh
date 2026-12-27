#!/usr/bin/env bash
# keep-alive — extends every deployed pool's (XLM, USDC) and the verifier's instance and code so
# they live at least DAYS more days. Payments no longer pay for this (see
# contracts/CONCLAVE_CHANGES.md); the operator runs it when the pool must stay up.
#
#   PAYER=conclave-deployer-2 bash scripts/keep-alive.sh 10          # show costs only
#   PAYER=conclave-deployer-2 bash scripts/keep-alive.sh 10 --send   # extend
#
# Testnet rent prices move a lot (simulated ~900-1,360 test XLM a day for the pool code on 2026-12-22; 4.25 test XLM
# paid for 14 days of everything on 2026-12-26), so the default is a dry run that prints each simulated fee.
set -euo pipefail
cd "$(dirname "$0")/.."

DAYS="${1:?usage: keep-alive.sh DAYS [--send]}"
SEND="${2:-}"
PAYER="${PAYER:-conclave-admin}"
NETWORK=testnet
LEDGERS=$((DAYS * 17280))

fee_of() { # simulated resource fee in XLM of an extend, nothing sent
	stellar contract extend "$@" --ledgers-to-extend "$LEDGERS" --source "$PAYER" --network "$NETWORK" --build-only 2>/dev/null |
		stellar tx simulate --source-account "$PAYER" --network "$NETWORK" 2>/dev/null |
		stellar tx decode --output json 2>/dev/null |
		python -I -c 'import json,sys
def f(o):
    if isinstance(o,dict):
        if "resource_fee" in o: return o["resource_fee"]
        for v in o.values():
            r=f(v)
            if r is not None: return r
r=f(json.load(sys.stdin)); print("%.2f" % (int(r)/1e7) if r else "?")'
}

# Not the two ASP contracts: the pools run with policy flags 0, so transact never
# reads them (contracts/pool/src/pool.rs, step 6) and they may expire unharmed.
# Extending them would cost ~650 test XLM a day for nothing.
# The pools share one code hash: it is extended once.
SEEN=" "
for target in $(node scripts/keep-alive-targets.mjs deployments/testnet.json); do
	name="${target%%:*}"; id="${target#*:}"
	hash="$(stellar contract info hash --id "$id" --network "$NETWORK" 2>/dev/null || true)"
	if [ -z "$hash" ]; then
		echo "warning: could not read the code hash for $name; its code was not extended" >&2
		MISSED=1
	fi
	case "$SEEN" in *" $hash "*) hash="" ;; *) [ -n "$hash" ] && SEEN="$SEEN$hash " ;; esac
	echo "$name instance: $(fee_of --id "$id") XLM"
	[ -n "$hash" ] && echo "$name code:     $(fee_of --wasm-hash "$hash") XLM"
	if [ "$SEND" = "--send" ]; then
		stellar contract extend --id "$id" --ledgers-to-extend "$LEDGERS" --source "$PAYER" --network "$NETWORK"
		[ -n "$hash" ] && stellar contract extend --wasm-hash "$hash" --ledgers-to-extend "$LEDGERS" --source "$PAYER" --network "$NETWORK"
	fi
done
[ "$SEND" = "--send" ] || echo "(dry run: add --send to extend)"
if [ "${MISSED:-0}" = 1 ] && [ "$SEND" = "--send" ]; then echo "error: some contract code was not extended (see the warnings above)" >&2; exit 1; fi

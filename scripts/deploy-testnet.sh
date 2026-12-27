#!/usr/bin/env bash
# deploy:testnet — deploys Conclave's pool to Stellar testnet.
#
#   1. builds the contracts, embedding OUR circuit's verification key in the verifier
#   2. deploys the two policy-tree contracts the pool's constructor requires
#      (the pool runs with policy "none", so neither is consulted for proofs)
#   3. deploys the verifier and the pool (native XLM, fee 0, tree depth 20)
#   4. with USDC=1, also a USDC pool (Circle's testnet USDC) on the same verifier and policy trees
#   5. writes the contract IDs to deployments/testnet.json (a "pools" list once there is a USDC pool)
#
# Needs the Stellar CLI identities conclave-admin (pool admin) and a key from
# `node scripts/dev-keys.mjs` (development keys: testnet only).
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
ADMIN=conclave-admin
# The account that pays for uploads and deploys. Contract code costs roughly
# 0.12 test XLM per byte on testnet (Dec 2026), so this may differ from the
# admin. It gets no rights over the pool: the pool's admin is set explicitly.
PAYER="${PAYER:-$ADMIN}"
STATE=deployments/testnet.state
VK="$PWD/build/keys/group_tx_2_2_vk.json"
WASM_DIR=contracts/target/wasm32v1-none/release
LEVELS=20
ASP_LEVELS=10

[[ -f "$VK" ]] || { echo "missing $VK: run node scripts/dev-keys.mjs" >&2; exit 1; }
ADMIN_ADDR="$(stellar keys address "$ADMIN")"

echo "== build (verification key: $VK)"
# soroban-sdk 29 refuses plain `cargo build` for contracts: build through the Stellar CLI.
for pkg in pool circom-groth16-verifier asp-membership asp-non-membership; do
	# Run inside contracts/ so rustup applies its rust-toolchain.toml (1.97.1 + wasm32v1-none).
	(cd contracts && VERIFIER_VK_JSON="$VK" stellar contract build --package "$pkg")
done

LOG="deployments/deploy-$(date -u +%Y%m%dT%H%M%SZ).log"
mkdir -p deployments
# Each call's full CLI output goes to $LOG; only the last line (the id or hash) is kept,
# and an empty result stops the script.
must() { [ -n "$2" ] || { echo "error: $1 returned nothing; see $LOG" >&2; exit 1; }; echo "$2"; }
deploy() { # deploy <wasm> [-- constructor args...]
	local wasm="$1"; shift
	local out; out="$(stellar contract deploy --wasm "$WASM_DIR/$wasm.wasm" --source "$PAYER" --network "$NETWORK" "$@" 2>>"$LOG" | tail -1)"
	must "deploy $wasm" "$out"
}
upload() {
	local out; out="$(stellar contract upload --wasm "$WASM_DIR/$1.wasm" --source "$PAYER" --network "$NETWORK" 2>>"$LOG" | tail -1)"
	must "upload $1" "$out"
}
# Resumable: each finished step is appended to $STATE as NAME=value. A rerun
# reuses a saved contract only if the deployed code matches today's build.
touch "$STATE"
saved() { { grep -E "^$1=" "$STATE" || true; } | tail -1 | cut -d= -f2; }
save() { echo "$1=$2" >> "$STATE"; }
wasm_hash() { sha256sum "$WASM_DIR/$1.wasm" | cut -d' ' -f1; }
deployed_hash() { # code hash of a deployed contract, or nothing
	local tmp; tmp="$(mktemp)"
	stellar contract fetch --id "$1" --network "$NETWORK" -o "$tmp" 2>>"$LOG" && sha256sum "$tmp" | cut -d' ' -f1
	rm -f "$tmp"
}
step_contract() { # step_contract NAME wasm [-- constructor args...]: reuse or deploy
	local name="$1" wasm="$2"; shift 2
	local id; id="$(saved "$name")"
	if [ -n "$id" ] && [ "$(deployed_hash "$id")" = "$(wasm_hash "$wasm")" ]; then
		echo "reusing $name $id" >&2; echo "$id"; return
	fi
	id="$(deploy "$wasm" "$@")"; save "$name" "$id"; echo "$id"
}
step_upload() { # step_upload NAME wasm: code hash, uploading only if needed
	local name="$1" wasm="$2" h; h="$(saved "$name")"
	if [ "$h" = "$(wasm_hash "$wasm")" ]; then echo "$h"; return; fi
	h="$(upload "$wasm")"; save "$name" "$h"; echo "$h"
}
latest_ledger() {
	curl -s -X POST -H 'content-type: application/json' \
		-d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' https://soroban-testnet.stellar.org |
		python -I -c 'import json,sys; print(json.load(sys.stdin)["result"]["sequence"])'
}

TOKEN="$(stellar contract id asset --asset native --network "$NETWORK")"
echo "native XLM contract: $TOKEN"

echo "== policy trees (required by the pool's constructor; policy is none)"
ASP_M_HASH="$(step_upload ASP_M_HASH asp_membership)"
ASP_NM_HASH="$(step_upload ASP_NM_HASH asp_non_membership)"
ASP_M="$(step_contract ASP_M asp_membership -- --admin "$ADMIN_ADDR" --levels "$ASP_LEVELS")"
ASP_NM="$(step_contract ASP_NM asp_non_membership -- --admin "$ADMIN_ADDR")"

echo "== verifier"
VERIFIER="$(step_contract VERIFIER circom_groth16_verifier)"

echo "== pool"
# Event history starts here; kept from the first attempt if the pool is reused.
# The pool's code does not change with the circuit, but it is bound to one verifier and one token at deploy
# time: reuse a saved pool only if it was made with these, or a new key would go to a pool that refuses it.
POOL_FOR="$VERIFIER $TOKEN"
if [ "$(saved POOL_FOR)" != "$POOL_FOR" ]; then save POOL ""; save DEPLOYED_LEDGER ""; fi
DEPLOYED_LEDGER="$(saved DEPLOYED_LEDGER)"
if [ -z "$(saved POOL)" ] || [ -z "$DEPLOYED_LEDGER" ]; then DEPLOYED_LEDGER="$(latest_ledger)"; save DEPLOYED_LEDGER "$DEPLOYED_LEDGER"; fi
POOL="$(step_contract POOL pool -- \
	--admin "$ADMIN_ADDR" --token "$TOKEN" --verifier "$VERIFIER" \
	--asp_membership "$ASP_M" --asp_non_membership "$ASP_NM" \
	--asp_membership_wasm_hash "$ASP_M_HASH" --asp_non_membership_wasm_hash "$ASP_NM_HASH" \
	--fee 0 --minimum_deposit_amount 0 --maximum_deposit_amount 1000000000000 \
	--levels "$LEVELS" --policy_flags 0 --kdf_domain Conclave)"
save POOL_FOR "$POOL_FOR"

# The USDC pool: only with USDC=1 (it is a separate deploy). Kept afterwards while it matches this verifier.
USDC_ISSUER=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 # Circle's testnet issuer (developers.circle.com)
USDC_TOKEN="$(stellar contract id asset --asset "USDC:$USDC_ISSUER" --network "$NETWORK")"
POOL_USDC_FOR="$VERIFIER $USDC_TOKEN"
if [ "$(saved POOL_USDC_FOR)" != "$POOL_USDC_FOR" ]; then save POOL_USDC ""; save DEPLOYED_LEDGER_USDC ""; fi
if [ "${USDC:-0}" = 1 ]; then
	echo "== USDC pool (token $USDC_TOKEN)"
	DEPLOYED_LEDGER_USDC="$(saved DEPLOYED_LEDGER_USDC)"
	if [ -z "$(saved POOL_USDC)" ] || [ -z "$DEPLOYED_LEDGER_USDC" ]; then DEPLOYED_LEDGER_USDC="$(latest_ledger)"; save DEPLOYED_LEDGER_USDC "$DEPLOYED_LEDGER_USDC"; fi
	step_contract POOL_USDC pool -- \
		--admin "$ADMIN_ADDR" --token "$USDC_TOKEN" --verifier "$VERIFIER" \
		--asp_membership "$ASP_M" --asp_non_membership "$ASP_NM" \
		--asp_membership_wasm_hash "$ASP_M_HASH" --asp_non_membership_wasm_hash "$ASP_NM_HASH" \
		--fee 0 --minimum_deposit_amount 0 --maximum_deposit_amount 1000000000000 \
		--levels "$LEVELS" --policy_flags 0 --kdf_domain Conclave >/dev/null
	save POOL_USDC_FOR "$POOL_USDC_FOR"
fi
POOL_USDC="$(saved POOL_USDC)"
DEPLOYED_LEDGER_USDC="$(saved DEPLOYED_LEDGER_USDC)"
POOLS=""
if [ -n "$POOL_USDC" ]; then
	POOLS=$(printf '  "pools": [\n    { "asset": "XLM", "pool": "%s", "token": "%s", "deployedLedger": %s },\n    { "asset": "USDC", "pool": "%s", "token": "%s", "deployedLedger": %s }\n  ],' \
		"$POOL" "$TOKEN" "$DEPLOYED_LEDGER" "$POOL_USDC" "$USDC_TOKEN" "$DEPLOYED_LEDGER_USDC")
fi

mkdir -p deployments
cat > deployments/testnet.json <<JSON
{
  "network": "testnet",
  "networkPassphrase": "Test SDF Network ; September 2015",
  "rpcUrl": "https://soroban-testnet.stellar.org",
  "admin": "$ADMIN_ADDR",
  "token": "$TOKEN",
  "verifier": "$VERIFIER",
  "aspMembership": "$ASP_M",
  "aspNonMembership": "$ASP_NM",
  "pool": "$POOL",
  "levels": $LEVELS,
  "deployedLedger": $DEPLOYED_LEDGER,
$POOLS
  "verificationKeySha256": "$(sha256sum "$VK" | cut -d' ' -f1)",
  "provingKeySha256": "$(sha256sum "${VK%_vk.json}.zkey" | cut -d' ' -f1)",
  "circuitWasmSha256": "$(sha256sum "$PWD/build/circuits/group_tx_2_2_js/group_tx_2_2.wasm" | cut -d' ' -f1)",
  "helperWasmSha256": {
    "note_helpers_$LEVELS": "$(sha256sum "$PWD/build/circuits/note_helpers_${LEVELS}_js/note_helpers_${LEVELS}.wasm" | cut -d' ' -f1)",
    "hash_helpers": "$(sha256sum "$PWD/build/circuits/hash_helpers_js/hash_helpers.wasm" | cut -d' ' -f1)"
  },
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON
cat deployments/testnet.json

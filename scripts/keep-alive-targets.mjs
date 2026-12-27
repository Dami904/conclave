// The contracts keep-alive.sh extends: every pool in the deployment record (XLM, and USDC once it exists) and the
// verifier. Not the two ASP contracts: pools run with policy flags 0 and never read them.
// Usage: node scripts/keep-alive-targets.mjs [deployments/testnet.json]  →  one "name:contractId" per line.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** @param {{ pool: string; verifier: string; pools?: { asset: string; pool: string }[] }} d */
export function keepAliveTargets(d) {
	const pools = d.pools?.length ? d.pools.map((p) => [`pool-${p.asset.toLowerCase()}`, p.pool]) : [["pool-xlm", d.pool]];
	if (!pools.some(([, id]) => id === d.pool)) pools.unshift(["pool-xlm", d.pool]);
	return [...pools, ["verifier", d.verifier]].map(([name, id]) => `${name}:${id}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	const d = JSON.parse(readFileSync(process.argv[2] ?? "deployments/testnet.json", "utf8"));
	for (const t of keepAliveTargets(d)) console.log(t);
}

// The assets Conclave has pools for, on testnet. Each wallet lives in exactly one pool, chosen when it is made
// (its parameters say which; wallets from before USDC are XLM). Both assets use 7 decimals on Stellar, so amounts
// are counted in the same smallest unit (a "stroop") whatever the asset.
export type AssetCode = "XLM" | "USDC";

export interface AssetInfo {
	code: AssetCode;
	decimals: 7;
	/** Deposits come out of the relayer's own test funds (a faucet), so they are capped. */
	maxDeposit: bigint;
	/** Where the relayer's own test funds for deposits come from (it pays deposits; someone tops it up from here). */
	source: string;
}

const UNIT = 10_000_000n;
export const ASSETS: Record<AssetCode, AssetInfo> = {
	XLM: { code: "XLM", decimals: 7, maxDeposit: 100n * UNIT, source: "the testnet faucet (Friendbot)" },
	USDC: { code: "USDC", decimals: 7, maxDeposit: 100n * UNIT, source: "Circle's testnet faucet (faucet.circle.com), into the relayer account, which needs a USDC trustline first" },
};
export const isAsset = (x: unknown): x is AssetCode => x === "XLM" || x === "USDC";

export interface PoolInfo {
	asset: AssetCode;
	pool: string;
	token: string;
	deployedLedger: number;
}

/** What a deployment record holds: one XLM pool at the top level (older records), and optionally a list of pools. */
export interface DeploymentPools {
	pool: string;
	token: string;
	deployedLedger: number;
	pools?: { asset: string; pool: string; token: string; deployedLedger: number }[];
}

export function poolsOf(d: DeploymentPools): PoolInfo[] {
	if (!d.pools?.length) return [{ asset: "XLM", pool: d.pool, token: d.token, deployedLedger: d.deployedLedger }];
	return d.pools.map((p) => {
		if (!isAsset(p.asset)) throw new Error(`the deployment lists a pool for an unknown asset: ${p.asset}`);
		return { asset: p.asset, pool: p.pool, token: p.token, deployedLedger: p.deployedLedger };
	});
}

export function poolFor(d: DeploymentPools, asset: AssetCode): PoolInfo {
	const p = poolsOf(d).find((x) => x.asset === asset);
	if (!p) throw new Error(`there is no ${asset} pool in this deployment yet`);
	return p;
}

/** The asset a wallet's parameters name; wallets made before USDC have none and are XLM. */
export const assetOf = (params?: { asset?: AssetCode }): AssetCode => params?.asset ?? "XLM";

/** 12500000n, "USDC" → "1.25 USDC". */
export function amountText(units: bigint, asset: AssetCode): string {
	const neg = units < 0n;
	const v = neg ? -units : units;
	const frac = (v % UNIT).toString().padStart(7, "0").replace(/0+$/, "");
	return `${neg ? "-" : ""}${v / UNIT}${frac ? `.${frac}` : ""} ${asset}`;
}

/** "4", "4.5" or "0.0000001" into the smallest unit. */
export function parseAmount(text: string): bigint {
	const m = /^\s*(\d{1,9})(?:\.(\d{1,7}))?\s*$/.exec(text);
	if (!m) throw new Error("Enter an amount like 4 or 2.5");
	return BigInt(m[1]!) * UNIT + BigInt((m[2] ?? "").padEnd(7, "0"));
}

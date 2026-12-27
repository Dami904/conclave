// Which assets this deployment has pools for: light (no engine, no circuits), so any page can ask.
import deployment from "../../deployments/testnet.json";
import { type AssetCode, poolsOf } from "../../src/core/assets";

/** The assets a new wallet may hold (XLM always; USDC once its pool is in the deployment record). */
export const availableAssets = (): AssetCode[] => poolsOf(deployment).map((p) => p.asset);

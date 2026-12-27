// Pools per asset: each wallet lives in one pool (XLM or USDC), chosen when it is made.
import { describe, expect, it } from "vitest";
import { ASSETS, amountText, assetOf, parseAmount, poolFor, poolsOf } from "../src/core/assets";
import { type WalletParams, checkParams } from "../src/core/setup";
import { formatReceiveAddress, parseReceiveAddress } from "../src/core/noteBox";
import { parsePayRequest, formatPayRequest } from "../src/core/payRequest";
import { KEM_PUB_BYTES } from "../src/core/pq";

const XLM_POOL = { asset: "XLM", pool: "CXLMPOOL", token: "CXLMTOKEN", deployedLedger: 10 } as const;
const USDC_POOL = { asset: "USDC", pool: "CUSDCPOOL", token: "CUSDCTOKEN", deployedLedger: 20 } as const;

describe("assets and pools", () => {
	it("reads the pools a deployment lists, or its one XLM pool from an older record", () => {
		expect(poolsOf({ pool: "CXLMPOOL", token: "CXLMTOKEN", deployedLedger: 10 })).toEqual([XLM_POOL]);
		const both = { pool: "CXLMPOOL", token: "CXLMTOKEN", deployedLedger: 10, pools: [XLM_POOL, USDC_POOL] };
		expect(poolFor(both, "USDC")).toEqual(USDC_POOL);
		expect(() => poolFor({ pool: "CXLMPOOL", token: "CXLMTOKEN", deployedLedger: 10 }, "USDC")).toThrow(/no USDC pool/);
		expect(() => poolsOf({ ...both, pools: [{ ...USDC_POOL, asset: "BTC" }] })).toThrow(/unknown asset/);
	});

	it("a wallet's asset comes from its parameters; older wallets are XLM", () => {
		const older: WalletParams = { v: 1, name: "a", threshold: 2, total: 2 };
		expect(assetOf(older)).toBe("XLM");
		expect(assetOf({ ...older, asset: "USDC" })).toBe("USDC");
		expect(() => checkParams({ v: 1, name: "a", threshold: 2, total: 2, asset: "DOGE" as never })).toThrow(/asset/);
		expect(() => checkParams({ v: 1, name: "a", threshold: 2, total: 2, asset: "USDC" })).not.toThrow();
	});

	it("writes and reads amounts with the asset's name; both use 7 decimals on Stellar", () => {
		expect(ASSETS.USDC.decimals).toBe(7);
		expect(amountText(12_500_000n, "USDC")).toBe("1.25 USDC");
		expect(amountText(-10_000_000n, "XLM")).toBe("-1 XLM");
		expect(parseAmount("1.25")).toBe(12_500_000n);
		expect(() => parseAmount("1.123456789")).toThrow();
	});

	it("a receive address says its asset: XLM addresses keep their form, USDC ones are marked", () => {
		const a = { owner: 5n, encKey: new Uint8Array(KEM_PUB_BYTES).fill(1) };
		const xlmText = formatReceiveAddress(a);
		const usdcText = formatReceiveAddress({ ...a, asset: "USDC" });
		expect(xlmText).toMatch(/^conclave2\.[0-9a-f]{64}\./);
		expect(usdcText).toMatch(/^conclave2\.usdc\.[0-9a-f]{64}\./);
		expect(parseReceiveAddress(xlmText).asset ?? "XLM").toBe("XLM");
		expect(parseReceiveAddress(usdcText).asset).toBe("USDC");
		expect(formatReceiveAddress(parseReceiveAddress(usdcText))).toBe(usdcText);
		expect(formatReceiveAddress({ ...a, asset: "XLM" })).toBe(xlmText); // one spelling per address
		expect(() => parseReceiveAddress(usdcText.replace(".usdc.", ".xlm."))).toThrow();
		// A payment request carries the address, so it carries the asset too.
		const link = formatPayRequest("https://x/app", { to: usdcText, amount: 10_000_000n });
		expect(parsePayRequest(new URL(link).hash.slice(1))?.to).toBe(usdcText);
	});
});

// A tab that does not hold the signing lock still shows the wallet: it reads,
// checks and lists every payment without touching the signing state.
import { describe, expect, it } from "vitest";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import type { SetupSession } from "../src/core/setupSession";
import { WalletRunner } from "../src/core/walletRunner";
import { setupTeams } from "./teams";

const XLM = STROOPS_PER_XLM;

describe("a second tab that only shows", () => {
	it("lists sent, cancelled and open payments without errors", async () => {
		const { runners, carry, pool } = await setupTeams();
		const sent = await carry(1, { kind: "deposit", amount: 2n * XLM }, [1, 2]);
		const off = await runners[0]!.propose({ kind: "deposit", amount: XLM }, { memo: "x" });
		await runners[0]!.cancel(off);
		const open = await runners[1]!.propose({ kind: "deposit", amount: XLM });
		await runners[2]!.approve(open);
		const session = (runners[0] as unknown as { session: SetupSession }).session;
		const viewer = new WalletRunner(session, { nonces: {} }, () => {}, pool.deps, false);
		const snap = await viewer.tick();
		expect(snap.proposals.find((p) => p.id === sent)!.sent).toBeTruthy();
		expect(snap.proposals.find((p) => p.id === off)!.cancelled).toBe(true);
		expect(snap.proposals.find((p) => p.id === open)!.approvals).toEqual([3]);
		await expect(viewer.propose({ kind: "deposit", amount: XLM })).rejects.toThrow(/Another tab/);
	});
});

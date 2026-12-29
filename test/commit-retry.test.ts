// An approval write that times out is UNKNOWN: it may never have reached the relay, or it may have
// landed with its reply lost. Either way the payment must still go out, with this seat's own nonces.
import { describe, expect, it } from "vitest";
import { type SignerState, type SpendView, showsMyCommit } from "../src/core/approval";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import { setupTeams } from "./teams";

const XLM = BigInt(STROOPS_PER_XLM);
const timeout = () => new Error("the relay did not answer in 30 s; the write may or may not have been saved; the next read will show it.");

type Write = (path: string, body: unknown) => Promise<"created" | "same" | "taken">;
/** Replaces one device's commit writes with `fake` (other writes go through). */
function onCommit(session: { write: Write }, fake: (real: Write, path: string, body: unknown) => Promise<"created" | "same" | "taken">) {
	const real = session.write.bind(session);
	session.write = (path, body) => (path.includes("/commit/") ? fake(real, path, body) : real(path, body));
	return () => {
		session.write = real;
	};
}

describe("an approval whose write timed out", () => {
	it("is sent again when it never reached the relay, and the payment goes out", async () => {
		const { runners, team, settle } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		const undo = onCommit(team[1]!, async () => {
			throw timeout(); // lost on the way: nothing written
		});
		await expect(runners[1]!.approve(id)).rejects.toThrow(/did not answer/);
		undo();
		await runners[0]!.approve(id);
		await settle();
		expect((await runners[0]!.tick()).proposals.find((p) => p.id === id)!.sent).toBeTruthy();
	});

	it("keeps its nonces when the write had landed and a re-send is told 'taken'", async () => {
		const { runners, team, settle } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		let first: [string, unknown] | undefined;
		const undo = onCommit(team[1]!, async (real, path, body) => {
			if (!first) {
				first = [path, body]; // held back: it lands later, just before the re-send
				throw timeout();
			}
			await real(...first);
			return real(path, body); // sealed afresh, so the relay answers "taken"
		});
		await expect(runners[1]!.approve(id)).rejects.toThrow(/did not answer/);
		await runners[1]!.tick(); // the re-send
		undo();
		await runners[0]!.approve(id);
		await settle();
		expect((await runners[0]!.tick()).proposals.find((p) => p.id === id)!.sent).toBeTruthy();
	});

	it("is never sent again once the payment is called off, and its nonces are deleted", async () => {
		const { runners, team } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		const undo = onCommit(team[1]!, async () => {
			throw timeout();
		});
		await expect(runners[1]!.approve(id)).rejects.toThrow(/did not answer/);
		undo();
		await runners[0]!.cancel(id); // the proposer calls it off alone
		let resent = 0;
		const count = onCommit(team[1]!, async (real, path, body) => {
			resent++;
			return real(path, body);
		});
		for (let r = 0; r < 3; r++) await runners[1]!.tick();
		count();
		expect(resent).toBe(0);
		expect(Object.keys(runners[1]!.signer.nonces).filter((k) => k.startsWith(id))).toEqual([]);
	});
});

describe("showsMyCommit", () => {
	const mine = { hiding: "1", binding: "2" } as never;
	const other = { hiding: "3", binding: "4" } as never;
	const view = (commitment: unknown) => ({ id: "p", round: 0, commits: [{ seat: 2, commitment }] }) as unknown as SpendView;
	const state = { nonces: { p: "n" }, commits: { p: mine } } as unknown as SignerState;
	it("is true only when the relay shows this device's own saved commitment", () => {
		expect(showsMyCommit(state, view(mine), 2)).toBe(true);
		expect(showsMyCommit(state, view(other), 2)).toBe(false); // another tab of this seat committed first
		expect(showsMyCommit(state, view(mine), 3)).toBe(false);
		expect(showsMyCommit({ nonces: {} }, view(mine), 2)).toBe(false);
	});
});


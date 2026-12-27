// Play alone (DEMO ONLY): one browser runs every member's device, so someone
// without teammates can try the whole flow. Setup is the real one, through
// the relay: each member claims a seat, the shares are made by DKG, and the
// codes are checked (automatically: every device is this one). The result is
// a wallet this browser can spend from alone, which defeats the point of a
// shared wallet: the screen says so, and it must never hold real money.
import type { RelayClient } from "./relayClient";
import type { WalletKeys } from "./seal";
import { type SetupState, type SetupStatus, type WalletParams, startCreator, startJoiner } from "./setup";
import { SetupSession } from "./setupSession";

export const ALONE_NAMES = ["Alice", "Bob", "Carol", "Dave", "Erin"];

export async function setupAlone(
	relay: RelayClient,
	keys: WalletKeys,
	params: Omit<WalletParams, "v">,
	onProgress: (step: string) => void = () => {},
): Promise<SetupState[]> {
	if (params.total > ALONE_NAMES.length) throw new Error(`play alone supports up to ${ALONE_NAMES.length} members`);
	const states = [startCreator(keys.walletId, ALONE_NAMES[0]!, params)];
	for (let k = 1; k < params.total; k++) states.push(startJoiner(keys.walletId, ALONE_NAMES[k]!));
	const sessions = states.map((s) => new SetupSession(relay, keys, s));
	const stepAll = async () => {
		const out: SetupStatus[] = [];
		for (const s of sessions) out.push(await s.step());
		return out;
	};
	for (let round = 0; round < 20; round++) {
		let status = await stepAll();
		const stopped = status.find((x) => x.step === "stopped");
		if (stopped) throw new Error(`setup stopped: ${stopped.reason}`);
		if (status.every((x) => x.step === "ready")) return sessions.map((s) => s.state);
		if (status.some((x) => x.step === "check-codes")) {
			onProgress("Checking each member's code");
			// Every member is on this device, so each reads the others' codes directly.
			const codes = new Map(status.map((x, k) => [sessions[k]!.state.seat!, x.step === "check-codes" ? x.myCode : undefined]));
			for (const [k, s] of sessions.entries()) {
				let x = status[k]!;
				while (x.step === "check-codes" && x.pending.length) {
					const seat = x.pending[0]!.seat;
					const code = codes.get(seat);
					if (!code) break; // that member has not reached the check yet
					x = await s.confirm(seat, code);
				}
			}
			status = await stepAll();
		}
		onProgress(status.some((x) => x.step === "generating") ? "Making the team key together" : "Members joining");
	}
	throw new Error("setup did not finish");
}

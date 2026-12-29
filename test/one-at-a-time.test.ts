import { describe, expect, it } from "vitest";
import { oneAtATime } from "../web/lib/oneAtATime";

const later = () => {
	let open!: () => void;
	const p = new Promise<void>((r) => {
		open = r;
	});
	return { p, open };
};

describe("setup steps run one at a time", () => {
	it("a member's tap during a background read waits its turn instead of being dropped", async () => {
		const lane = oneAtATime();
		const read = later();
		const ran: string[] = [];
		const poll = lane.run(async () => {
			await read.p;
			ran.push("read");
		}, true);
		const tap = lane.run(async () => {
			ran.push("tap");
			return "stopped";
		});
		read.open();
		await poll;
		expect(await tap).toBe("stopped");
		expect(ran).toEqual(["read", "tap"]);
	});

	it("a background read while another step runs is skipped, not queued", async () => {
		const lane = oneAtATime();
		const step = later();
		const ran: string[] = [];
		const first = lane.run(async () => {
			await step.p;
			ran.push("first");
		});
		const skipped = lane.run(async () => {
			ran.push("poll");
		}, true);
		step.open();
		await first;
		expect(await skipped).toBeUndefined();
		expect(ran).toEqual(["first"]);
	});

	it("a failed step does not block the next one", async () => {
		const lane = oneAtATime();
		await expect(lane.run(async () => Promise.reject(new Error("relay down")))).rejects.toThrow("relay down");
		expect(await lane.run(async () => "next")).toBe("next");
	});

	it("two taps queued behind a read run in the order they were made", async () => {
		const lane = oneAtATime();
		const read = later();
		const ran: string[] = [];
		void lane.run(async () => {
			await read.p;
			ran.push("read");
		}, true);
		const one = lane.run(async () => ran.push("first tap"));
		const two = lane.run(async () => ran.push("second tap"));
		const skipped = lane.run(async () => ran.push("poll"), true); // a poll while taps wait is skipped
		read.open();
		await Promise.all([one, two, skipped]);
		expect(ran).toEqual(["read", "first tap", "second tap"]);
	});
});


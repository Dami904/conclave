// The first-load message: which of the three steps is running, how much was read, and for how long.
import { describe, expect, it, vi } from "vitest";
import { loadProgress, progressText } from "../web/lib/loadProgress";

describe("first-load progress", () => {
	it("words each step, with the notes read so far and the seconds waited", () => {
		expect(progressText(undefined, 0)).toBe("Starting… (0 s)");
		expect(progressText({ step: 1, notes: 0 }, 2)).toBe("Step 1 of 3 · Reading the pool's history from our copy… (2 s)");
		expect(progressText({ step: 2, notes: 1234 }, 5)).toBe("Step 2 of 3 · Catching up with Stellar · 1,234 notes read (5 s)");
		expect(progressText({ step: 3, notes: 1 }, 9)).toBe("Step 3 of 3 · Reading the team's sealed documents · 1 note read (9 s)");
	});

	it("tells listeners about each step and lets them stop listening", () => {
		const seen: number[] = [];
		const stop = loadProgress.listen((p) => seen.push(p.step));
		loadProgress.set({ step: 1, notes: 0 });
		loadProgress.set({ step: 2, notes: 10 });
		stop();
		loadProgress.set({ step: 3, notes: 10 });
		expect(seen).toEqual([1, 2]);
		expect(loadProgress.current()?.step).toBe(3);
	});

	it("keeps going when a listener throws: a display bug must not stop the wallet loading", () => {
		const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
		const seen: number[] = [];
		const a = loadProgress.listen(() => {
			throw new Error("broken card");
		});
		const b = loadProgress.listen((p) => seen.push(p.step));
		expect(() => loadProgress.set({ step: 2, notes: 0 })).not.toThrow();
		expect(seen).toEqual([2]);
		expect(quiet).toHaveBeenCalled();
		a();
		b();
		quiet.mockRestore();
	});
});

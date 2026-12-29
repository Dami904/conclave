/**
 * Runs setup steps one at a time. A background read (`background = true`) that arrives while a step
 * runs or waits is skipped: the next poll will read anyway. A member's own action is never dropped:
 * it waits for the step in progress, then runs. (Dropping it lost "None of these" taps that landed
 * during a poll, with nothing on screen to say so.)
 */
export function oneAtATime() {
	let tail: Promise<unknown> = Promise.resolve();
	let inFlight = 0;
	return {
		run<T>(job: () => Promise<T>, background = false): Promise<T | undefined> {
			if (background && inFlight > 0) return Promise.resolve(undefined);
			inFlight++;
			const next = tail.then(job).finally(() => {
				inFlight--;
			});
			tail = next.catch(() => undefined);
			return next;
		},
	};
}

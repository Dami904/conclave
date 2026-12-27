// One tab per wallet signs (Web Locks). The lock is held while the wallet page is
// open in this tab and let go when the page closes it, so coming back to the
// wallet, or another tab taking over, always works.

type Locks = Pick<LockManager, "request">;

/**
 * Takes the lock `name` if it is free now (resolves true). If another tab holds
 * it, resolves false, waits in line, and calls `later` once it is granted.
 * Aborting `signal` lets go of the lock, held or queued.
 */
export function holdSigningLock(locks: Locks | undefined, name: string, later: () => void, signal: AbortSignal): Promise<boolean> {
	if (!locks) return Promise.resolve(true); // very old browser: no lock (docs/LIMITATIONS.md)
	const untilAbort = () =>
		new Promise<void>((resolve) => {
			if (signal.aborted) resolve();
			else signal.addEventListener("abort", () => resolve(), { once: true });
		});
	return new Promise((resolve) => {
		void locks
			.request(name, { ifAvailable: true }, (lock) => {
				resolve(lock !== null);
				if (lock) return untilAbort();
				if (signal.aborted) return undefined;
				void locks
					.request(name, { signal }, () => {
						if (signal.aborted) return undefined;
						later();
						return untilAbort();
					})
					.catch(() => undefined); // aborted while waiting in line
				return undefined;
			})
			.catch(() => resolve(false));
	});
}

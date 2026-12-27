// Notifications through the browser's own Notification API (no push service, nothing
// leaves the device). Only while a Conclave tab is open, only when it is in the
// background, and naming nothing (no wallet, amount or recipient): they can show on a lock screen.
import type { WalletInbox } from "./inbox";
import { device } from "./wallets";

const flag = () => `conclave${device() ? `:${device()}` : ""}:notify`;

export const notifySupported = () => typeof Notification !== "undefined";
export const notifyOn = () => notifySupported() && Notification.permission === "granted" && localStorage.getItem(flag()) === "on";

/** Asks the browser (needs a click), and remembers the choice on this device. */
export async function turnNotifyOn(): Promise<boolean> {
	if (!notifySupported()) throw new Error("this browser does not show notifications");
	const p = await Notification.requestPermission();
	if (p !== "granted") throw new Error("the browser did not allow notifications; change it in the site settings");
	localStorage.setItem(flag(), "on");
	return true;
}
export const turnNotifyOff = () => localStorage.removeItem(flag());

/**
 * What to say about payments that newly need this device, given those already seen.
 * The first pass only learns what is there (no burst of old news on opening the app).
 */
export function toNotify(seen: Set<string> | undefined, inbox: readonly WalletInbox[]): { seen: Set<string>; say: { tag: string; text: string }[] } {
	const now = new Set<string>();
	const say: { tag: string; text: string }[] = [];
	for (const w of inbox) {
		for (const i of w.items) {
			if (!i.needsMe) continue;
			const tag = `${w.walletId}/${i.id}`;
			now.add(tag);
			if (seen && !seen.has(tag)) say.push({ tag, text: "A payment is waiting for your approval." });
		}
	}
	return { seen: now, say };
}

export function show(say: readonly { tag: string; text: string }[]) {
	if (!notifyOn() || !document.hidden) return;
	for (const s of say) {
		try {
			const n = new Notification("Conclave", { body: s.text, tag: s.tag });
			n.onclick = () => {
				window.focus();
				location.hash = "approvals";
				n.close();
			};
		} catch (e) {
			console.error("showing a notification failed", e);
		}
	}
}

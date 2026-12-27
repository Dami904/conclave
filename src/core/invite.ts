// Invite links. Everything a device needs to join comes after `#`, which
// browsers never send to a server:
//
//   https://<app>/#join=<walletId>.<secret>
//     walletId: 32 hex chars (16 random bytes) — the relay mailbox name
//     secret:   43 base64url chars (32 random bytes) — opens and authenticates
//               the wallet's documents (see seal.ts)
//
// The wallet's name, threshold and size are in a sealed document, not in the
// link, so a leaked link shows a relay nothing.

const b64url = {
	encode(bytes: Uint8Array): string {
		return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
	},
	decode(text: string): Uint8Array {
		const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
		return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
	},
};

export interface Invite { walletId: string; secret: Uint8Array }

const WALLET_ID = /^[0-9a-f]{32}$/;

export function formatInvite(appUrl: string, invite: Invite): string {
	if (!WALLET_ID.test(invite.walletId)) throw new Error("bad wallet id");
	if (invite.secret.length !== 32) throw new Error("wallet secret must be 32 bytes");
	const base = appUrl.split("#")[0]!;
	return `${base}#join=${invite.walletId}.${b64url.encode(invite.secret)}`;
}

/** Reads an invite from a full link or from just its `#…` part. Throws on anything malformed. */
export function parseInvite(link: string): Invite {
	const hash = link.includes("#") ? link.slice(link.indexOf("#") + 1) : link;
	const m = /^join=([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/.exec(hash.trim());
	if (!m) throw new Error("this is not a Conclave invite link");
	const secret = b64url.decode(m[2]!);
	if (secret.length !== 32) throw new Error("this is not a Conclave invite link");
	return { walletId: m[1]!, secret };
}

/** A repair link: an invite for one seat, made by a teammate for a member whose device was lost. */
export function formatRepairLink(appUrl: string, invite: Invite, seat: number): string {
	if (!Number.isInteger(seat) || seat < 1 || seat > 99) throw new Error("bad seat");
	return `${formatInvite(appUrl, invite).replace("#join=", "#repair=")}.${seat}`;
}

export function parseRepairLink(link: string): Invite & { seat: number } {
	const hash = link.includes("#") ? link.slice(link.indexOf("#") + 1) : link;
	const m = /^repair=([0-9a-f]{32}\.[A-Za-z0-9_-]{43})\.([1-9]\d?)$/.exec(hash.trim());
	if (!m) throw new Error("this is not a Conclave repair link");
	return { ...parseInvite(`join=${m[1]}`), seat: Number(m[2]) };
}

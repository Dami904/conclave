// A passkey that unlocks this device: WebAuthn with the PRF extension, which gives
// a secret only the authenticator (after a fingerprint, face or PIN) can produce.
// Nothing is sent to a server; the challenge is random because there is nothing to
// prove to anyone but this browser.
import { randomBytes } from "@noble/ciphers/utils.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

const b64url = (b: ArrayBuffer) =>
	btoa(String.fromCharCode(...new Uint8Array(b)))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

type PrfResults = { enabled?: boolean; results?: { first?: ArrayBuffer } };
const prfOf = (cred: PublicKeyCredential) => (cred.getClientExtensionResults() as { prf?: PrfResults }).prf;

export const passkeysAvailable = () => typeof window !== "undefined" && !!window.PublicKeyCredential;

/** Asks for one of these passkeys and returns its PRF output. */
export async function getPrf(keys: { credentialId: string; prfSalt: string }[]): Promise<{ credentialId: string; prf: Uint8Array }> {
	const evalByCredential = Object.fromEntries(keys.map((k) => [k.credentialId, { first: hexToBytes(k.prfSalt) }]));
	const cred = (await navigator.credentials.get({
		publicKey: {
			challenge: randomBytes(32),
			rpId: location.hostname,
			allowCredentials: keys.map((k) => ({ type: "public-key" as const, id: fromB64url(k.credentialId) })),
			userVerification: "required",
			extensions: { prf: { evalByCredential } } as AuthenticationExtensionsClientInputs,
		},
	})) as PublicKeyCredential | null;
	if (!cred) throw new Error("no passkey was chosen");
	const first = prfOf(cred)?.results?.first;
	if (!first) throw new Error("this passkey cannot unlock Conclave (it does not support the PRF extension); use your passphrase");
	return { credentialId: cred.id, prf: new Uint8Array(first) };
}

/** Makes a passkey for this device and returns its PRF output. */
export async function createPrfPasskey(): Promise<{ credentialId: string; prfSalt: Uint8Array; prf: Uint8Array }> {
	if (!passkeysAvailable()) throw new Error("this browser has no passkeys");
	const prfSalt = randomBytes(32);
	const cred = (await navigator.credentials.create({
		publicKey: {
			rp: { name: "Conclave", id: location.hostname },
			user: { id: randomBytes(16), name: "Conclave on this device", displayName: "Conclave" },
			challenge: randomBytes(32),
			pubKeyCredParams: [
				{ type: "public-key", alg: -7 },
				{ type: "public-key", alg: -257 },
			],
			authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
			extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
		},
	})) as PublicKeyCredential | null;
	if (!cred) throw new Error("no passkey was made");
	const prf = prfOf(cred);
	if (prf?.enabled === false) throw new Error("this passkey cannot unlock Conclave (no PRF support); use a passphrase instead");
	const credentialId = b64url(cred.rawId);
	const first = prf?.results?.first;
	// Some authenticators give the PRF output only when asked again.
	const out = first ? new Uint8Array(first) : (await getPrf([{ credentialId, prfSalt: bytesToHex(prfSalt) }])).prf;
	return { credentialId, prfSalt, prf: out };
}

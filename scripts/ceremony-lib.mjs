// Helpers for the proving-key ceremony (scripts/ceremony.mjs), kept apart so they can be tested.
import { createReadStream } from "node:fs";
import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/**
 * Phase 1: the public Perpetual Powers of Tau run by Privacy & Scaling Explorations, truncated to 2^15 = 32768
 * constraints after its 80th contribution (group_tx_2_2 has 17460). The Hermez copy snarkjs documents is no
 * longer served (its hosts answer 403 since 2026). PSE publishes no hash for the truncated files, so this is the
 * blake2b-512 of the file downloaded over HTTPS from PSE's own host on 2026-12-24. A full
 * `snarkjs powersoftau verify` was started but not finished (many hours on a laptop); anyone can run it and compare.
 */
export const PHASE1 = {
	power: 15,
	file: "ppot_0080_15.ptau",
	url: "https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_15.ptau",
	blake2b: "a6dd3adcf80f6716c4d082be2626e790af1f5ed3d760814dc439a07d91e93421382c91d4f705abe8cd90ef1956e4b7eaf58db29d81be5abe624dab4dae827f24",
};

/** blake2b-512 of a file, streamed. */
export async function fileBlake2b(path) {
	const h = blake2b.create({ dkLen: 64 });
	for await (const chunk of createReadStream(path)) h.update(chunk);
	return bytesToHex(h.digest());
}

/** Throws unless the file is exactly the published phase-1 file. */
export async function checkPhase1(path, expected = PHASE1.blake2b) {
	const got = await fileBlake2b(path);
	if (got !== expected) throw new Error(`${path} is not the pinned phase-1 file (blake2b ${got.slice(0, 16)}…, expected ${expected.slice(0, 16)}…)`);
	return got;
}

/** A beacon must be a ledger closed after every contribution: its hash, 64 hex chars. */
export function beaconFromLedger(ledger, afterTime) {
	if (!ledger || typeof ledger.hash !== "string" || !/^[0-9a-f]{64}$/.test(ledger.hash)) throw new Error("the ledger has no usable hash");
	const closed = Date.parse(ledger.closed_at);
	if (!Number.isFinite(closed)) throw new Error("the ledger has no close time");
	if (afterTime !== undefined && closed <= afterTime) throw new Error("the beacon ledger closed before the last contribution; pick a later one");
	return ledger.hash;
}

/** One line per step for docs/CEREMONY.md, so anyone can check the chain of contributions. */
export function transcriptLine(step) {
	const safe = (s) => String(s).replace(/[|\n\r]/g, " ").slice(0, 80);
	// Hashes are kept whole (a 512-bit contribution hash is 128 hex digits); anything else is refused.
	const hash = String(step.hash);
	if (!/^[0-9a-f]{1,128}$/i.test(hash)) throw new Error(`step ${step.n}: not a hash`);
	return `| ${step.n} | ${safe(step.kind)} | ${safe(step.name)} | ${safe(step.at)} | \`${hash}\` |`;
}

/**
 * The contribution hash snarkjs prints after "Contribution Hash:": 512 bits as sixteen groups of eight hex digits
 * over four lines. Colour codes and line layout are ignored; anything shorter than the whole hash is refused.
 */
export function contributionHash(out) {
	const i = out.search(/Contribution Hash:/i);
	if (i < 0) throw new Error("snarkjs did not print a contribution hash");
	// biome-ignore lint/suspicious/noControlCharactersInRegex: strips terminal colour codes
	const text = out.slice(i + "Contribution Hash:".length).replace(/\x1b\[[0-9;]*m/g, "");
	const groups = [];
	for (const tok of text.split(/\s+/)) {
		if (!tok) continue;
		if (!/^[0-9a-f]{8}$/i.test(tok)) break;
		groups.push(tok.toLowerCase());
		if (groups.length === 16) break;
	}
	if (groups.length !== 16) throw new Error("snarkjs did not print the whole contribution hash");
	return groups.join("");
}

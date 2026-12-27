// The proving-key ceremony for group_tx_2_2, replacing the single-machine dev keys.
//
//   Phase 1  the public Perpetual Powers of Tau (many contributors), checked against its pinned hash.
//   Phase 2  this circuit: several people each add randomness in turn; then a random beacon
//            (the hash of a Stellar testnet ledger that closed after the last contribution) seals it.
//
// The keys are safe if any one contributor threw their randomness away. Every step is
// recorded in docs/CEREMONY.md so anyone can re-run `verify`.
//
//   node scripts/ceremony.mjs phase1 <path to ppot_0080_15.ptau>
//   node scripts/ceremony.mjs init
//   node scripts/ceremony.mjs contribute "<name>"        (each contributor, on their own machine, in turn)
//   node scripts/ceremony.mjs beacon <ledger sequence>   (a ledger that closes after the last contribution)
//   node scripts/ceremony.mjs verify
//
// Files go to build/ceremony (git-ignored); only docs/CEREMONY.md and the verification key are published.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { PHASE1, beaconFromLedger, checkPhase1, contributionHash, fileBlake2b, transcriptLine } from "./ceremony-lib.mjs";

const dir = "build/ceremony";
const r1cs = "build/circuits/group_tx_2_2.r1cs";
const ptau = `${dir}/${PHASE1.file}`;
const record = "docs/CEREMONY.md";
const state = `${dir}/state.json`;
// Fixed: the beacon must come from the public testnet ledger, not a server of anyone's choosing.
const HORIZON = "https://horizon-testnet.stellar.org";
mkdirSync(dir, { recursive: true });

const snarkWithInput = (input, ...args) => execFileSync("node", ["node_modules/snarkjs/build/cli.cjs", ...args], { input, stdio: ["pipe", "pipe", "inherit"] }).toString();
const snark = (...args) => execFileSync("node", ["node_modules/snarkjs/build/cli.cjs", ...args], { stdio: ["ignore", "pipe", "inherit"] }).toString();
const load = () => (existsSync(state) ? JSON.parse(readFileSync(state, "utf8")) : { steps: [] });
const keep = (s) => {
	writeFileSync(`${state}.partial`, JSON.stringify(s, null, 2));
	renameSync(`${state}.partial`, state);
};
const zkeyAt = (n) => `${dir}/group_tx_2_2_${String(n).padStart(4, "0")}.zkey`;
const latest = (s) => s.steps.length - 1;

function writeRecordHeader() {
	if (existsSync(record)) return;
	writeFileSync(
		record,
		`# Proving-key ceremony: group_tx_2_2

Phase 1 is the public Perpetual Powers of Tau (Privacy & Scaling Explorations, 80 contributions), file
\`${PHASE1.file}\` from ${PHASE1.url} (blake2b \`${PHASE1.blake2b}\`; PSE publishes no hash for this file, so this
is the hash of the copy we downloaded over HTTPS from PSE's own host on 2026-12-24). A full
\`snarkjs powersoftau verify\` of this file was started but not finished (it ran for many hours on a laptop and was
stopped), so the file is trusted on its source and pinned hash; \`pnpm ceremony verify\` still checks the final key
against it and the circuit. Anyone can run the full check: \`snarkjs powersoftau verify ${PHASE1.file}\`.
Phase 2 is below: each contributor added randomness in turn, then a Stellar ledger hash that closed after the last
contribution was applied as a beacon. The keys are sound if any one contributor discarded their randomness.

To check: build the circuit (\`pnpm circuits:build\`), fetch the phase-1 file, then
\`node scripts/ceremony.mjs verify\` with the final key; it must print the verification key hash at the bottom.

| # | step | by | at | contribution hash |
|---|------|----|----|-------------------|
`,
	);
}

const [cmd, arg] = process.argv.slice(2);
switch (cmd) {
	case "phase1": {
		if (!arg) throw new Error(`usage: phase1 <path to ${PHASE1.file}> (from ${PHASE1.url})`);
		await checkPhase1(arg);
		if (arg !== ptau) copyFileSync(arg, ptau);
		console.log(`phase 1 ok: ${PHASE1.file} matches its pinned hash`);
		break;
	}
	case "init": {
		await checkPhase1(ptau);
		if (!existsSync(r1cs)) throw new Error("build the circuit first: pnpm circuits:build");
		const s = load();
		if (s.steps.length) throw new Error("already started; to start over, delete build/ceremony/state.json and the .zkey files");
		snark("groth16", "setup", r1cs, ptau, `${zkeyAt(0)}.partial`);
		renameSync(`${zkeyAt(0)}.partial`, zkeyAt(0));
		const step = { n: 0, kind: "setup", name: "groth16 setup", at: new Date().toISOString(), hash: await fileBlake2b(zkeyAt(0)) };
		keep({ steps: [step] });
		writeRecordHeader();
		appendFileSync(record, `${transcriptLine(step)}\n`);
		console.log("phase 2 started; now each contributor runs: node scripts/ceremony.mjs contribute \"<name>\"");
		break;
	}
	case "contribute": {
		const name = (arg ?? "").trim();
		if (!name) throw new Error('usage: contribute "<your name>"');
		const s = load();
		if (!s.steps.length) throw new Error("run init first");
		if (s.steps.at(-1).kind === "beacon") throw new Error("the ceremony is sealed by its beacon; no more contributions");
		const n = latest(s) + 1;
		// Randomness from this machine, given to snarkjs on its standard input (its own prompt),
		// so it never appears in the process list or on disk.
		const out = snarkWithInput(`${randomBytes(64).toString("hex")}\n`, "zkey", "contribute", zkeyAt(n - 1), `${zkeyAt(n)}.partial`, `--name=${name}`);
		renameSync(`${zkeyAt(n)}.partial`, zkeyAt(n));
		const step = { n, kind: "contribution", name, at: new Date().toISOString(), hash: contributionHash(out) };
		s.steps.push(step);
		keep(s);
		appendFileSync(record, `${transcriptLine(step)}\n`);
		console.log(`contribution ${n} by ${name} recorded; pass ${zkeyAt(n)} to the next contributor`);
		break;
	}
	case "beacon": {
		const seq = Number(arg);
		if (!Number.isInteger(seq) || seq < 1) throw new Error("usage: beacon <ledger sequence> (announce it before it closes)");
		const s = load();
		if (s.steps.filter((x) => x.kind === "contribution").length < 2) throw new Error("wait for at least two contributions");
		if (s.steps.at(-1).kind === "beacon") throw new Error("already sealed");
		const res = await fetch(`${HORIZON}/ledgers/${seq}`);
		if (!res.ok) throw new Error(`ledger ${seq} is not closed yet (${res.status}); try again after it closes`);
		const hash = beaconFromLedger(await res.json(), Date.parse(s.steps.at(-1).at));
		const n = latest(s) + 1;
		snark("zkey", "beacon", zkeyAt(n - 1), `${zkeyAt(n)}.partial`, hash, "10", "-n=Stellar ledger beacon");
		renameSync(`${zkeyAt(n)}.partial`, zkeyAt(n));
		const step = { n, kind: "beacon", name: `Stellar testnet ledger ${seq}`, at: new Date().toISOString(), hash };
		s.steps.push(step);
		keep(s);
		copyFileSync(zkeyAt(n), `${dir}/group_tx_2_2_final.zkey`);
		snark("zkey", "export", "verificationkey", `${dir}/group_tx_2_2_final.zkey`, `${dir}/group_tx_2_2_vk.json`);
		appendFileSync(record, `${transcriptLine(step)}\n`);
		console.log("sealed. Now: node scripts/ceremony.mjs verify");
		break;
	}
	case "verify": {
		await checkPhase1(ptau);
		const final = `${dir}/group_tx_2_2_final.zkey`;
		if (!existsSync(final)) throw new Error("no final key yet");
		const out = snark("zkey", "verify", r1cs, ptau, final);
		if (!/ZKey Ok!/i.test(out)) throw new Error(`the final key does not verify:\n${out}`);
		const vk = await fileBlake2b(`${dir}/group_tx_2_2_vk.json`);
		console.log(out.split("\n").filter((l) => /contribution|beacon|ZKey Ok/i.test(l)).join("\n"));
		console.log(`verification key blake2b: ${vk}`);
		if (!readFileSync(record, "utf8").includes(vk)) appendFileSync(record, `\nVerification key (blake2b of group_tx_2_2_vk.json): \`${vk}\`\n`);
		break;
	}
	case "clean-partials":
		for (const f of readdirSync(dir)) if (f.endsWith(".partial")) rmSync(`${dir}/${f}`);
		break;
	default:
		console.log("usage: node scripts/ceremony.mjs phase1|init|contribute|beacon|verify");
		process.exit(cmd ? 1 : 0);
}

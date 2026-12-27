// DEVELOPMENT ONLY: makes Groth16 proof keys for group_tx_2_2 from a
// throwaway setup run on this machine. Whoever runs a setup can forge proofs,
// so these keys must never protect real money. Output goes to build/keys
// (git-ignored).
//
// Every step writes to a temporary file and renames it only when the step
// finished, so an interrupted run never leaves a file that looks complete.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";

const dir = "build/keys";
const power = process.env.PTAU_POWER ?? "15"; // 2^15 = 32768 >= 17460 constraints
mkdirSync(dir, { recursive: true });
const entropy = () => randomBytes(32).toString("hex");

/** Runs one snarkjs step whose last argument is its output file, atomically. */
function step(...args) {
	const out = args.at(-1);
	const tmp = `${out}.partial`;
	rmSync(tmp, { force: true });
	const t = Date.now();
	execFileSync("node", ["node_modules/snarkjs/build/cli.cjs", ...args.slice(0, -1), tmp], { stdio: ["ignore", "ignore", "inherit"] });
	renameSync(tmp, out);
	console.log(`${args[0]} ${args[1]}: ${((Date.now() - t) / 1000).toFixed(1)} s`);
}
/** Same, for snarkjs commands that take extra arguments after the output file. */
function stepWithFlags(args, out, flags) {
	const tmp = `${out}.partial`;
	rmSync(tmp, { force: true });
	const t = Date.now();
	execFileSync("node", ["node_modules/snarkjs/build/cli.cjs", ...args, tmp, ...flags], { stdio: ["ignore", "ignore", "inherit"] });
	renameSync(tmp, out);
	console.log(`${args[0]} ${args[1]}: ${((Date.now() - t) / 1000).toFixed(1)} s`);
}

/** A .ptau file is a header plus sections; check they all exist and fill the file exactly. */
function ptauComplete(file) {
	if (!existsSync(file)) return false;
	const d = readFileSync(file);
	if (d.subarray(0, 4).toString() !== "ptau") return false;
	const declared = d.readUInt32LE(8);
	let pos = 12;
	let found = 0;
	while (pos + 12 <= d.length) {
		pos += 12 + Number(d.readBigUInt64LE(pos + 4));
		found++;
	}
	return pos === d.length && found === declared;
}

const p0 = `${dir}/dev_0.ptau`;
const p1 = `${dir}/dev_1.ptau`;
const ptau = `${dir}/dev_${power}_final.ptau`;
if (!ptauComplete(ptau)) {
	if (!ptauComplete(p1)) {
		if (!ptauComplete(p0)) step("powersoftau", "new", "bn128", power, p0);
		stepWithFlags(["powersoftau", "contribute", p0], p1, ["--name=dev", `-e=${entropy()}`]);
	}
	step("powersoftau", "prepare", "phase2", p1, ptau);
	if (!ptauComplete(ptau)) throw new Error(`${ptau} is incomplete after prepare`);
}
step("groth16", "setup", "build/circuits/group_tx_2_2.r1cs", ptau, `${dir}/group_tx_2_2_0.zkey`);
stepWithFlags(["zkey", "contribute", `${dir}/group_tx_2_2_0.zkey`], `${dir}/group_tx_2_2.zkey`, ["--name=dev", `-e=${entropy()}`]);
step("zkey", "export", "verificationkey", `${dir}/group_tx_2_2.zkey`, `${dir}/group_tx_2_2_vk.json`);

// Signs a transaction with a Stellar CLI identity (`stellar tx sign`), so the
// secret key never leaves the CLI's key store. For local runs and live tests;
// the hosted server signs with a key from its environment instead.
import { spawn } from "node:child_process";

export function cliSigner(identity: string, network = "testnet") {
	return (xdr: string) =>
		new Promise<string>((resolve, reject) => {
			const p = spawn("stellar", ["tx", "sign", "--sign-with-key", identity, "--network", network], { stdio: ["pipe", "pipe", "pipe"] });
			let out = "";
			let err = "";
			p.stdout.on("data", (d) => (out += d));
			p.stderr.on("data", (d) => (err += d));
			const timer = setTimeout(() => p.kill(), 30_000);
			p.on("error", reject);
			p.on("close", (code) => {
				clearTimeout(timer);
				const signed = out.trim();
				if (code === 0 && /^[A-Za-z0-9+/=]+$/.test(signed)) resolve(signed);
				else reject(new Error(`stellar tx sign failed (exit ${code}): ${err.trim().slice(0, 200)}`));
			});
			p.stdin.end(xdr);
		});
}

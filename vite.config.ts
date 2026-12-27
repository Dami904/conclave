// Dev backend for `pnpm dev`: the blind relay at /v1 (kept in .dev-relay), the
// relayer, the pool history copy and the circuit files, on port 8787. The app
// itself runs under `next dev` (web/), which forwards these routes here.
// Production uses src/server instead.
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { defineConfig, type Plugin } from "vite";
import { createRelay } from "./src/relay/handler";
import { consoleLogger } from "./src/relay/log";
import { fileStore } from "./src/relay/fileStore";
import { type TransactRequest, type TransactResult, transact } from "./src/relayer/transact";
import { HistoryMirror } from "./src/relayer/historyMirror";
import { rpc } from "@stellar/stellar-sdk";

/** The only build outputs the browser may fetch: circuits and the proving key. Never .ptau or other keys. */
const ARTIFACTS: Record<string, string> = {
	"group_tx_2_2.wasm": "build/circuits/group_tx_2_2_js/group_tx_2_2.wasm",
	"group_tx_2_2.zkey": "build/keys/group_tx_2_2.zkey",
	"note_helpers_20.wasm": "build/circuits/note_helpers_20_js/note_helpers_20.wasm",
	"hash_helpers.wasm": "build/circuits/hash_helpers_js/hash_helpers.wasm",
};

function artifacts(): Plugin {
	return {
		name: "conclave-artifacts",
		configureServer(server) {
			server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
				const name = /^\/artifacts\/([a-z0-9_.]+)$/.exec(req.url ?? "")?.[1];
				const file = name ? ARTIFACTS[name] : undefined;
				if (!file) return next();
				if (!existsSync(file)) { res.statusCode = 404; return res.end(`missing ${file}: run pnpm circuits:build / dev keys`); }
				res.setHeader("content-type", name!.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
				res.setHeader("content-length", statSync(file).size);
				createReadStream(file).pipe(res);
			});
		},
	};
}

/** Dev history mirror: GET /pool/history?from=<commitment index>. */
function devHistoryMirror(): Plugin {
	const dep = JSON.parse(readFileSync("deployments/testnet.json", "utf8")) as { pool: string; rpcUrl: string; deployedLedger: number };
	return {
		name: "conclave-history-mirror",
		configureServer(server) {
			mkdirSync(".dev-relay", { recursive: true });
			const mirror = new HistoryMirror(new rpc.Server(dep.rpcUrl), dep.pool, dep.deployedLedger, ".dev-relay/pool-history.json", consoleLogger);
			mirror.start();
			server.httpServer?.once("close", () => mirror.stop());
			server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
				const m = /^\/pool\/history\?from=(\d{1,9})$/.exec(req.url ?? "");
				if (!m || req.method !== "GET") return next();
				res.setHeader("content-type", "application/json");
				res.end(JSON.stringify(mirror.read(Number(m[1]))));
			});
		},
	};
}

/** Dev relayer: submits proven spends with the CLI identity `conclave-relayer` (the key stays in the CLI). */
function devRelayer(): Plugin {
	return {
		name: "conclave-dev-relayer",
		configureServer(server) {
			// Only for `pnpm dev`: needs the Stellar CLI and its `conclave-relayer` identity.
			const dep = JSON.parse(readFileSync("deployments/testnet.json", "utf8")) as { pool: string; token: string };
			const relayerAddress = execFileSync("stellar", ["keys", "address", "conclave-relayer"], { encoding: "utf8" }).trim();
			const cfg = { pool: dep.pool, token: dep.token, network: "testnet", identity: "conclave-relayer", relayerAddress };
			server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
				if (req.url === "/relayer/info" && req.method === "GET") {
					res.setHeader("content-type", "application/json");
					return res.end(JSON.stringify({ address: relayerAddress }));
				}
				if (req.url !== "/relayer/transact" || req.method !== "POST") return next();
				const chunks: Buffer[] = [];
				for await (const c of req) chunks.push(c as Buffer);
				let result: TransactResult;
				try {
					result = await transact(cfg, JSON.parse(Buffer.concat(chunks).toString("utf8")) as TransactRequest);
				} catch (error) {
					consoleLogger.error("relayer request failed", { error });
					result = { status: "failed", reason: "bad request" };
				}
				consoleLogger.info("relayer", { result });
				res.setHeader("content-type", "application/json");
				res.end(JSON.stringify(result));
			});
		},
	};
}

function devRelay(): Plugin {
	return {
		name: "conclave-dev-relay",
		configureServer(server) {
			const handle = createRelay(fileStore(".dev-relay"), consoleLogger);
			server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
				if (!req.url?.startsWith("/v1/")) return next();
				const chunks: Buffer[] = [];
				for await (const c of req) chunks.push(c as Buffer);
				const body = chunks.length ? Buffer.concat(chunks) : undefined;
				const headers = new Headers();
				for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
				const response = await handle(
					new Request(`http://localhost${req.url}`, { method: req.method, headers, body: req.method === "GET" ? undefined : body }),
				);
				res.statusCode = response.status;
				for (const [k, v] of response.headers) res.setHeader(k, v);
				res.end(Buffer.from(await response.arrayBuffer()));
			});
		},
	};
}

export default defineConfig({
	root: "web/public",
	plugins: [devRelay(), devRelayer(), devHistoryMirror(), artifacts()],
	server: {
		port: 8787,
		strictPort: true,
		fs: {
			// Only what the app imports. Circuit files go through /artifacts (an allowlist);
			// key material, setup files and secrets are never reachable.
			strict: true,
			allow: ["web/public", "src", "packages", "node_modules", "deployments/testnet.json"],
			deny: [".env", ".env.*", "**/*.ptau", "**/build/**", "**/*.toml", "**/PLAN.md", "**/CLAUDE.md"],
		},
	},
});

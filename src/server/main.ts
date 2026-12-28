// Starts the hosted server. Configuration comes from the environment:
//   PORT            default 8080
//   DATA_DIR        relay documents and the pool history copy (default ./data); must persist across restarts
//   STATIC_DIR      the built app (default ./dist)
//   ARTIFACTS_DIR   circuit files and proving key (default ./dist/artifacts)
//   RELAYER_SECRET  the relayer account's secret key (testnet). Set it as a secret in the host's settings,
//                   never in a file in the repo. Without it the app works read-only: nothing can be sent.
//   RELAYER_CLI_IDENTITY  local runs only, instead of RELAYER_SECRET: sign with this Stellar CLI identity
//                   (the key stays in the CLI's store)
//   PROXY_SECRET    with the same value set on Vercel: only requests Vercel forwards (it adds the
//                   secret as x-conclave-proxy) and the container's own health check are served
//   TRUST_PROXY=N   N trusted proxies in front (usually 1 on a host): the visitor address is the Nth
//                   X-Forwarded-For entry from the right. Unset: the socket address.
import { createServer } from "node:http";
import { join } from "node:path";
import { Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import deployment from "../../deployments/testnet.json";
import { fileStore } from "../relay/fileStore";
import { consoleLogger } from "../relay/log";
import { HistoryMirror } from "../relayer/historyMirror";
import { sdkGateway } from "../relayer/sdkGateway";
import { cliSigner } from "../relayer/cliSigner";
import { execFileSync } from "node:child_process";
import { MAX_REQUEST_BYTES, checkBuildRecord, createApp, fromSite, visitorOf } from "./app";
import { checkArtifactFiles } from "./artifacts";
import { readCapped } from "./readBody";
import { LOW_RELAYER_XLM, readLifetimes, readXlm } from "./lifetime";
import { type PoolInfo, poolFor, poolsOf } from "../core/assets";

const env = process.env;
const port = Number(env.PORT ?? 8080);
const dataDir = env.DATA_DIR ?? "data";
const staticDir = env.STATIC_DIR ?? "dist";
// Refuse to serve an app whose CSP would block its own scripts (a blank page).
checkBuildRecord(staticDir);

// The proving key must be the one the deployed verifier was made from; any other
// key gives proofs the pool refuses (error 7). Stop now rather than serve it.
const artifactsDir = env.ARTIFACTS_DIR ?? join(staticDir, "artifacts");
checkArtifactFiles(artifactsDir, deployment);

const xlmPool = poolFor(deployment, "XLM");
const mirror = new HistoryMirror(new rpc.Server(deployment.rpcUrl), xlmPool.pool, xlmPool.deployedLedger, join(dataDir, "pool-history.json"), consoleLogger);
type Relayer = NonNullable<Parameters<typeof createApp>[0]["relayer"]>;
// One way to sign for every pool: the relayer account is the same; only the pool, token and asset differ.
let makeRelayer: ((p: PoolInfo) => Relayer) | undefined;
if (env.RELAYER_SECRET) {
	const signer = Keypair.fromSecret(env.RELAYER_SECRET);
	const relayerAddress = signer.publicKey();
	makeRelayer = (p) => ({
		cfg: { pool: p.pool, token: p.token, asset: p.asset, network: "testnet", identity: "env", relayerAddress },
		gateway: sdkGateway({ rpcUrl: deployment.rpcUrl, pool: p.pool, networkPassphrase: Networks.TESTNET, relayerAddress, signer, log: consoleLogger }),
	});
	consoleLogger.info("relayer ready", { relayerAddress });
} else if (env.RELAYER_CLI_IDENTITY) {
	const identity = env.RELAYER_CLI_IDENTITY;
	const relayerAddress = execFileSync("stellar", ["keys", "address", identity], { encoding: "utf8" }).trim();
	makeRelayer = (p) => ({
		cfg: { pool: p.pool, token: p.token, asset: p.asset, network: "testnet", identity, relayerAddress },
		gateway: sdkGateway({ rpcUrl: deployment.rpcUrl, pool: p.pool, networkPassphrase: Networks.TESTNET, relayerAddress, sign: cliSigner(identity), log: consoleLogger }),
	});
	consoleLogger.info("relayer ready (CLI identity)", { relayerAddress });
} else {
	consoleLogger.info("no RELAYER_SECRET: read-only, nothing can be sent");
}
const relayer = makeRelayer?.(xlmPool);
// Further pools (USDC): each with its own history copy and relayer setup.
const extra = poolsOf(deployment).filter((p) => p.asset !== "XLM");
const extraMirrors = new Map(extra.map((p) => [p.pool, new HistoryMirror(new rpc.Server(deployment.rpcUrl), p.pool, p.deployedLedger, join(dataDir, `pool-history-${p.asset.toLowerCase()}.json`), consoleLogger)]));
const pools = Object.fromEntries(extra.map((p) => [p.pool, { mirror: extraMirrors.get(p.pool)!, relayer: makeRelayer?.(p) }]));
if (extra.length) consoleLogger.info("more pools", { pools: extra.map((p) => `${p.asset} ${p.pool}`) });

// Contract lifetimes change slowly: read them at most every 10 minutes. Only the
// contracts a payment uses (the ASP trees are not read with policy flags 0).
const rpcServer = new rpc.Server(deployment.rpcUrl);
let lifetimes: { at: number; value: Promise<unknown> } | undefined;
let balance: { at: number; value: number | undefined } | undefined;
const health = async () => {
	if (!lifetimes || Date.now() - lifetimes.at > 600_000) {
		const value = readLifetimes(rpcServer, deployment.rpcUrl, { pool: deployment.pool, verifier: deployment.verifier, ...Object.fromEntries(extra.map((p) => [`pool${p.asset}`, p.pool])) });
		lifetimes = { at: Date.now(), value };
		value.catch(() => { lifetimes = undefined; });
	}
	const l = (await lifetimes.value) as Awaited<ReturnType<typeof readLifetimes>>;
	const soonest = Math.min(...l.entries.map((e) => e.daysLeft ?? 0));
	if (soonest < 3) consoleLogger.error("contracts expire soon: run scripts/keep-alive.sh", { soonest });
	let relayerXlm: number | undefined;
	if (relayer) {
		// At most one balance read a minute, however often /health is called.
		if (!balance || Date.now() - balance.at > 60_000) {
			const value = await readXlm(rpcServer, relayer.cfg.relayerAddress).catch((error) => {
				consoleLogger.error("could not read the relayer balance", { error: (error as Error).message });
				return undefined;
			});
			balance = { at: Date.now(), value };
			if (value !== undefined && value < LOW_RELAYER_XLM) consoleLogger.error("relayer balance low: top it up", { relayerXlm: value });
		}
		relayerXlm = balance.value;
	}
	const sinceSync = mirror.lastSyncAt ? Math.round((Date.now() - mirror.lastSyncAt) / 1000) : undefined;
	if (mirror.lastError) consoleLogger.error("pool history copy is not syncing", { error: mirror.lastError, sinceSync });
	const others = extra.map((p) => ({ asset: p.asset, pool: p.pool, mirror: extraMirrors.get(p.pool)!.lastLedger, mirrorError: extraMirrors.get(p.pool)!.lastError }));
	for (const o of others) if (o.mirrorError) consoleLogger.error("pool history copy is not syncing", o);
	return { pool: deployment.pool, pools: others, mirror: mirror.lastLedger, mirrorError: mirror.lastError, mirrorSecondsSinceSync: sinceSync, ledger: l.ledger, soonestExpiryDays: soonest, lifetimes: l.entries, relayerXlm };
};

const handle = createApp({
	health,
	staticDir,
	artifactsDir,
	store: fileStore(join(dataDir, "relay")),
	mirror,
	relayer,
	pool: xlmPool.pool,
	pools,
	rpcOrigin: new URL(deployment.rpcUrl).origin,
	log: consoleLogger,
});

// Set on the backend and on Vercel alike: the backend then answers only requests forwarded by the site.
const proxySecret = env.PROXY_SECRET || undefined;
if (proxySecret) consoleLogger.info("only requests through the site are served (PROXY_SECRET set)");
else consoleLogger.info("no PROXY_SECRET: the backend answers callers on any address");
const header = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const server = createServer(async (req, res) => {
	try {
		// Cap the body before and while reading it: one huge upload must not exhaust memory.
		const body = await readCapped(req, req.headers["content-length"], MAX_REQUEST_BYTES);
		if (!body) {
			res.writeHead(413, { connection: "close" }).end();
			req.destroy();
			return;
		}
		if (!fromSite(header(req.headers["x-conclave-proxy"]), req.socket.remoteAddress, proxySecret)) {
			res.writeHead(403, { "content-type": "text/plain; charset=utf-8" }).end("Use the site's own address.\n");
			return;
		}
		const headers = new Headers();
		for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
		const forwarded = req.headers["x-forwarded-for"];
		const visitor = visitorOf(Array.isArray(forwarded) ? forwarded.join(",") : forwarded, req.socket.remoteAddress, Number(env.TRUST_PROXY ?? 0));
		const hasBody = req.method !== "GET" && req.method !== "HEAD";
		const response = await handle(new Request(`http://local${req.url}`, { method: req.method, headers, body: hasBody ? new Uint8Array(body) : undefined }), visitor);
		res.statusCode = response.status;
		for (const [k, v] of response.headers) res.setHeader(k, v);
		res.end(req.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
	} catch (error) {
		consoleLogger.error("request failed", { url: req.url, error: (error as Error).message });
		res.statusCode = 500;
		res.end();
	}
});

mirror.start();
for (const m of extraMirrors.values()) m.start();
server.listen(port, () => consoleLogger.info("conclave server listening", { port, dataDir, staticDir }));
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { mirror.stop(); for (const m of extraMirrors.values()) m.stop(); server.close(() => process.exit(0)); });

// The browser tests' server: the real app (createApp: static files, CSP, relay) with an
// in-memory relay, no relayer and no history mirror. Nothing here talks to testnet.
// Built by vite.e2e.config.ts; run by playwright.config.ts.
import { createServer } from "node:http";
import { join } from "node:path";
import deployment from "../deployments/testnet.json";
import { memoryStore } from "../src/relay/memoryStore";
import { createApp, MAX_REQUEST_BYTES } from "../src/server/app";
import { readCapped } from "../src/server/readBody";

const port = Number(process.env.PORT ?? 4173);
const staticDir = process.env.STATIC_DIR ?? "dist";
const quiet = { info() {}, error: (msg: string, detail?: unknown) => console.error(msg, detail ?? "") };

const handle = createApp({
	staticDir,
	artifactsDir: join(staticDir, "artifacts"),
	store: memoryStore(),
	mirror: { read: () => ({ lastLedger: 0, commitments: [], nullifiers: [] }) },
	rpcOrigin: new URL(deployment.rpcUrl).origin,
	log: quiet,
});

createServer(async (req, res) => {
	try {
		const body = await readCapped(req, req.headers["content-length"], MAX_REQUEST_BYTES);
		if (!body) return void res.writeHead(413).end();
		const headers = new Headers();
		for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
		const hasBody = req.method !== "GET" && req.method !== "HEAD";
		const r = await handle(new Request(`http://local${req.url}`, { method: req.method, headers, body: hasBody ? new Uint8Array(body) : undefined }), "e2e");
		res.statusCode = r.status;
		for (const [k, v] of r.headers) res.setHeader(k, v);
		res.end(req.method === "HEAD" ? undefined : Buffer.from(await r.arrayBuffer()));
	} catch (e) {
		console.error("e2e request failed", req.url, e);
		res.statusCode = 500;
		res.end();
	}
}).listen(port, "127.0.0.1", () => console.log(`e2e server on 127.0.0.1:${port}`));

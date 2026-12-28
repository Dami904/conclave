// The node request handler in front of the app (createApp): refuses callers that did not come through
// the site before reading anything from them, caps the body, works out the visitor's address for the
// rate limits, and turns the app's Response into the node response.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Logger } from "../relay/log";
import { MAX_REQUEST_BYTES, fromSite, visitorOf } from "./app";
import { readCapped } from "./readBody";

/** What a proxy secret may look like; the Vercel build (scripts/vercel-output.mjs) holds the same rule. */
export const PROXY_SECRET_PATTERN = /^[A-Za-z0-9_-]{32,}$/;

/**
 * The secrets the site may send: PROXY_SECRET, and while it is being changed PROXY_SECRET_PREVIOUS.
 * None set: every caller is served. A malformed one (a pasted newline, say) stops the server at start,
 * since it would otherwise refuse every request from the site with nothing in the log to say why.
 */
export function proxySecrets(env: Record<string, string | undefined>): string[] {
	const current = env.PROXY_SECRET || undefined;
	const previous = env.PROXY_SECRET_PREVIOUS || undefined;
	if (previous && !current) throw new Error("PROXY_SECRET_PREVIOUS needs PROXY_SECRET as well");
	for (const [name, v] of [["PROXY_SECRET", current], ["PROXY_SECRET_PREVIOUS", previous]] as const) {
		if (v !== undefined && !PROXY_SECRET_PATTERN.test(v)) throw new Error(`${name} must be 32+ letters, digits, - or _ (check for a stray space or newline)`);
	}
	return [current, previous].filter((v): v is string => v !== undefined);
}

const REFUSAL_LOG_EVERY_MS = 60_000;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function createNodeHandler(opts: {
	handle: (req: Request, visitor: string) => Promise<Response>;
	log: Logger;
	secrets: string[];
	trustProxy: number;
	/** The caller's address; the socket's unless a test says otherwise. */
	remoteOf?: (req: IncomingMessage) => string | undefined;
	now?: () => number;
}) {
	const remoteOf = opts.remoteOf ?? ((req: IncomingMessage) => req.socket.remoteAddress);
	const now = opts.now ?? Date.now;
	// Refusals are logged at most once a minute, with a count, so probing cannot flood the log; a site
	// whose secret does not match still shows up within a minute. The header's value is never logged.
	let lastLogged = Number.NEGATIVE_INFINITY;
	let refusedSinceLast = 0;
	const noteRefusal = (req: IncomingMessage, remote: string | undefined, hadHeader: boolean) => {
		refusedSinceLast++;
		if (now() - lastLogged < REFUSAL_LOG_EVERY_MS) return;
		opts.log.error("refused a request that did not come through the site", { path: req.url?.split("?")[0], remote, hadHeader, refusedSinceLast });
		lastLogged = now();
		refusedSinceLast = 0;
	};

	return async (req: IncomingMessage, res: ServerResponse) => {
		try {
			const remote = remoteOf(req);
			const sent = first(req.headers["x-conclave-proxy"]);
			if (!fromSite(sent, remote, opts.secrets)) {
				noteRefusal(req, remote, sent !== undefined);
				// Nothing is read from a refused caller: the connection closes once the answer is out. A caller
				// still uploading may see the connection reset instead of the 403.
				res.on("finish", () => req.destroy());
				res.writeHead(403, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end("Use the site's own address.\n");
				return;
			}
			// Cap the body before and while reading it: one huge upload must not exhaust memory.
			const body = await readCapped(req, req.headers["content-length"], MAX_REQUEST_BYTES);
			if (!body) {
				res.writeHead(413, { connection: "close" }).end();
				req.destroy();
				return;
			}
			const headers = new Headers();
			for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string" && k !== "x-conclave-proxy") headers.set(k, v);
			const forwarded = req.headers["x-forwarded-for"];
			const visitor = visitorOf(Array.isArray(forwarded) ? forwarded.join(",") : forwarded, remote, opts.trustProxy);
			const hasBody = req.method !== "GET" && req.method !== "HEAD";
			const response = await opts.handle(new Request(`http://local${req.url}`, { method: req.method, headers, body: hasBody ? new Uint8Array(body) : undefined }), visitor);
			res.statusCode = response.status;
			for (const [k, v] of response.headers) res.setHeader(k, v);
			res.end(req.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
		} catch (error) {
			opts.log.error("request failed", { url: req.url, error: (error as Error).message });
			if (!res.headersSent) res.statusCode = 500;
			res.end();
		}
	};
}

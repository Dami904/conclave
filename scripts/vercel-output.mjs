// The Vercel build output (Build Output API v3): the built app as static files, served with
// the same headers the Node server sends (src/server/app.ts securityHeaders; the test checks
// they match), and every backend path forwarded to the backend. The browser only ever talks
// to one address, so connect-src 'self' still holds. Written by build-web.mjs on Vercel.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Mirrors securityHeaders() in src/server/app.ts; test/vercel-output.test.ts fails if they drift. */
function securityHeaders(rpcOrigin, scriptHashes) {
	return {
		"content-security-policy": [
			"default-src 'self'",
			["script-src 'self' 'wasm-unsafe-eval'", ...scriptHashes].join(" "),
			"worker-src 'self' blob:",
			`connect-src 'self' ${rpcOrigin}`,
			"style-src 'self'",
			"img-src 'self' data:",
			"object-src 'none'",
			"base-uri 'none'",
			"frame-ancestors 'none'",
			"form-action 'none'",
		].join("; "),
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
		"cross-origin-opener-policy": "same-origin",
		"permissions-policy": "camera=(), microphone=(), geolocation=()",
	};
}

const regexEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The routes: headers first (they continue), then the backend paths, then the files, then the 404 page. */
export function vercelConfig({ backend, rpcOrigin, scripts, workers, proxySecret }) {
	if (typeof proxySecret !== "string" || !/^[A-Za-z0-9_-]{32,}$/.test(proxySecret)) {
		throw new Error("PROXY_SECRET must be set on Vercel (32+ letters, digits, - or _, the same value as on the backend): the backend refuses requests without it");
	}
	const url = URL.canParse(backend ?? "") ? new URL(backend) : undefined;
	if (url?.protocol !== "https:" || backend !== url.origin) {
		throw new Error("CONCLAVE_BACKEND_URL must be the backend's bare https origin, such as https://conclave.up.railway.app");
	}
	// Every forwarded request carries the site's secret, so the backend can refuse anyone calling it
	// directly. The value is written into the routing config at build time (Vercel does not expand
	// $VARIABLES there); that config is never served, and `set` replaces any header a visitor sends.
	const signed = [{ type: "request.headers", op: "set", target: { key: "x-conclave-proxy" }, args: proxySecret }];
	return {
		version: 3,
		routes: [
			{ src: "/(.*)", headers: securityHeaders(rpcOrigin, scripts), continue: true },
			{ src: "/csp-hashes.json", status: 404 },
			// A worker's CSP comes from its own cached response, so workers are never cached for good.
			...workers.map((w) => ({ src: regexEscape(w), headers: { "cache-control": "no-cache" }, continue: true })),
			{ src: "/_next/static/(.*)", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
			{ src: "/v1/(.*)", dest: `${backend}/v1/$1`, transforms: signed },
			{ src: "/pool/history", dest: `${backend}/pool/history`, transforms: signed },
			{ src: "/relayer/(info|transact)", dest: `${backend}/relayer/$1`, transforms: signed },
			{ src: "/health", dest: `${backend}/health`, transforms: signed },
			{ src: "/artifacts/([a-z0-9_.]+)", dest: `${backend}/artifacts/$1`, transforms: signed },
			{ handle: "filesystem" },
			{ src: "/(.*)", status: 404, dest: "/404.html" },
		],
	};
}

/** Writes .vercel/output: dist/ as the static files, and the routes. */
export function writeVercelOutput({ dist, backend, rpcOrigin, scripts, workers, proxySecret }) {
	const config = vercelConfig({ backend, rpcOrigin, scripts, workers, proxySecret });
	const out = ".vercel/output";
	rmSync(out, { recursive: true, force: true });
	mkdirSync(out, { recursive: true });
	cpSync(dist, join(out, "static"), { recursive: true });
	writeFileSync(join(out, "config.json"), JSON.stringify(config, null, "\t"));
	return out;
}

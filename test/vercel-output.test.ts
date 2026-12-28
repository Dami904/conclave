// The Vercel build output: the page served with the very headers the Node server sends, and every
// backend path forwarded to the backend, so the browser only ever talks to one address.
import { describe, expect, it } from "vitest";
import { securityHeaders } from "../src/server/app";
// @ts-expect-error plain .mjs script
import { vercelConfig } from "../scripts/vercel-output.mjs";

type Transform = { type: string; op: string; target: { key: string }; args: string; env?: string[] };
type Route = { src?: string; dest?: string; status?: number; headers?: Record<string, string>; continue?: boolean; handle?: string; transforms?: Transform[] };
const backend = "https://conclave-backend.example.app";
const rpcOrigin = "https://soroban-testnet.stellar.org";
const scripts = ["'sha256-abc='"];
const config = (over: Record<string, unknown> = {}) => vercelConfig({ backend, rpcOrigin, scripts, workers: ["/_next/static/chunks/w.js"], proxySecret: "s".repeat(32), ...over }) as { version: number; routes: Route[] };

describe("vercel output", () => {
	it("sends the server's own security headers on every page", () => {
		const { version, routes } = config();
		expect(version).toBe(3);
		const all = routes.find((r) => r.src === "/(.*)" && r.continue);
		expect(all?.headers).toEqual(securityHeaders(rpcOrigin, scripts));
	});

	it("forwards every backend path to the backend, and nothing else", () => {
		const { routes } = config();
		const proxied = routes.filter((r) => r.dest?.startsWith(backend)).map((r) => [r.src, r.dest]);
		expect(proxied).toEqual([
			["/v1/(.*)", `${backend}/v1/$1`],
			["/pool/history", `${backend}/pool/history`],
			["/relayer/(info|transact)", `${backend}/relayer/$1`],
			["/health", `${backend}/health`],
			["/artifacts/([a-z0-9_.]+)", `${backend}/artifacts/$1`],
		]);
		// The proxies come before the static files, and an unknown page gets the app's 404 page.
		const fs = routes.findIndex((r) => r.handle === "filesystem");
		expect(routes.findIndex((r) => r.dest?.startsWith(backend))).toBeLessThan(fs);
		expect(routes.at(-1)).toEqual({ src: "/(.*)", status: 404, dest: "/404.html" });
	});

	it("signs every forwarded request with the site's secret, so the backend can refuse direct callers", () => {
		const { routes } = config();
		const proxied = routes.filter((r) => r.dest?.startsWith(backend));
		expect(proxied.length).toBe(5);
		for (const r of proxied) {
			expect(r.transforms, r.src).toEqual([
				{ type: "request.headers", op: "set", target: { key: "x-conclave-proxy" }, args: "s".repeat(32) },
			]);
		}
		// Nothing else carries the secret.
		expect(routes.filter((r) => r.transforms && !r.dest?.startsWith(backend))).toEqual([]);
	});

	it("never serves the build's own hash list, and caches hashed files but not workers", () => {
		const { routes } = config();
		expect(routes.find((r) => r.src === "/csp-hashes.json")?.status).toBe(404);
		const worker = routes.findIndex((r) => r.src === "/_next/static/chunks/w\\.js");
		const hashed = routes.findIndex((r) => r.src === "/_next/static/(.*)");
		expect(routes[worker]?.headers?.["cache-control"]).toBe("no-cache");
		expect(routes[hashed]?.headers?.["cache-control"]).toBe("public, max-age=31536000, immutable");
		expect(worker).toBeLessThan(hashed);
	});

	it("refuses to build without a proxy secret, which would leave the backend refusing the site", () => {
		for (const bad of [undefined, "", "short", `${"s".repeat(32)} x`, `${"s".repeat(32)}\n`]) {
			expect(() => config({ proxySecret: bad }), String(bad)).toThrow(/PROXY_SECRET/);
		}
	});

	it("refuses a backend that is not a bare https origin", () => {
		for (const bad of [undefined, "", "http://plain.example", "https://x.example/", "https://x.example/path", "not a url"]) {
			expect(() => config({ backend: bad }), String(bad)).toThrow(/CONCLAVE_BACKEND_URL/);
		}
	});
});

// The node request handler in front of the app: it refuses callers that did not come through the
// site before it reads anything, logs refusals without flooding, and accepts a previous secret
// while the secret is being changed.
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createNodeHandler, proxySecrets } from "../src/server/nodeHandler";

const NOW = "n".repeat(64);
const OLD = "o".repeat(64);

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

/** Serves the handler on a free port; `remote` stands in for the caller's address. */
async function serve(opts: { secrets: string[]; remote?: string; now?: () => number }) {
	const handled: string[] = [];
	const logged: { msg: string; fields: Record<string, unknown> }[] = [];
	const handler = createNodeHandler({
		handle: async (req: Request, visitor: string) => {
			handled.push(`${req.method} ${new URL(req.url).pathname} ${visitor}`);
			return new Response("ok");
		},
		log: { info: () => {}, error: (msg: string, fields: Record<string, unknown> = {}) => void logged.push({ msg, fields }) },
		secrets: opts.secrets,
		trustProxy: 0,
		remoteOf: () => opts.remote ?? "203.0.113.9",
		now: opts.now,
	});
	server = createServer(handler);
	await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
	const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return { base, handled, logged };
}

describe("refusing callers that did not come through the site", () => {
	it("serves everyone when no secret is set", async () => {
		const { base, handled } = await serve({ secrets: [] });
		expect((await fetch(`${base}/health`)).status).toBe(200);
		expect(handled).toEqual(["GET /health 203.0.113.9"]);
	});

	it("refuses a direct caller with 403 and never reaches the app", async () => {
		const { base, handled } = await serve({ secrets: [NOW] });
		expect((await fetch(`${base}/health`)).status).toBe(403);
		expect((await fetch(`${base}/health`, { headers: { "x-conclave-proxy": "guess" } })).status).toBe(403);
		expect(handled).toEqual([]);
	});

	it("refuses before reading the body: a large upload gets 403 (or a reset), never 413", async () => {
		const { base, handled } = await serve({ secrets: [NOW] });
		for (let i = 0; i < 5; i++) {
			// The server stops listening to a refused caller, so a client still uploading may see a reset.
			const status = await fetch(`${base}/relayer/transact`, { method: "POST", body: "x".repeat(200 * 1024) }).then(
				(r) => r.status,
				() => "reset",
			);
			expect([403, "reset"]).toContain(status);
		}
		expect(handled).toEqual([]);
	});

	it("serves the site's requests, with the current or the previous secret", async () => {
		const { base, handled } = await serve({ secrets: [NOW, OLD] });
		expect((await fetch(`${base}/health`, { headers: { "x-conclave-proxy": NOW } })).status).toBe(200);
		expect((await fetch(`${base}/health`, { headers: { "x-conclave-proxy": OLD } })).status).toBe(200);
		expect(handled.length).toBe(2);
	});

	it("serves the container's own loopback health check", async () => {
		const { base, handled } = await serve({ secrets: [NOW], remote: "127.0.0.1" });
		expect((await fetch(`${base}/health`)).status).toBe(200);
		expect(handled.length).toBe(1);
	});

	it("logs refusals at most once a minute, with a count, and never the header", async () => {
		let t = 0;
		const { base, logged } = await serve({ secrets: [NOW], now: () => t });
		for (let i = 0; i < 5; i++) await fetch(`${base}/v1/w/abc`, { headers: { "x-conclave-proxy": "secret-guess" } });
		expect(logged.length).toBe(1);
		expect(logged[0]?.msg).toMatch(/refused/);
		expect(logged[0]?.fields).toMatchObject({ path: "/v1/w/abc", remote: "203.0.113.9", hadHeader: true });
		t = 61_000;
		await fetch(`${base}/health`);
		expect(logged.length).toBe(2);
		expect(logged[1]?.fields).toMatchObject({ refusedSinceLast: 5, hadHeader: false });
		expect(JSON.stringify(logged)).not.toContain("secret-guess");
	});
});

describe("reading the secrets from the environment", () => {
	it("is open with none, and reads the current and previous secret", () => {
		expect(proxySecrets({})).toEqual([]);
		expect(proxySecrets({ PROXY_SECRET: NOW })).toEqual([NOW]);
		expect(proxySecrets({ PROXY_SECRET: NOW, PROXY_SECRET_PREVIOUS: OLD })).toEqual([NOW, OLD]);
	});

	it("refuses to start with a malformed secret, such as one pasted with a newline", () => {
		for (const bad of ["short", `${NOW}\n`, ` ${NOW}`, `${NOW} x`]) {
			expect(() => proxySecrets({ PROXY_SECRET: bad }), JSON.stringify(bad)).toThrow(/PROXY_SECRET/);
		}
		expect(() => proxySecrets({ PROXY_SECRET: NOW, PROXY_SECRET_PREVIOUS: "bad" })).toThrow(/PROXY_SECRET_PREVIOUS/);
		expect(() => proxySecrets({ PROXY_SECRET_PREVIOUS: OLD })).toThrow(/PROXY_SECRET_PREVIOUS needs PROXY_SECRET/);
	});
});

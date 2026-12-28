// After a deploy behind Vercel: the site's backend paths answer, and the backend's own address refuses
// callers without the site's secret. Catches a secret that differs between Vercel and the backend
// (the site answers 403) and a header rule Vercel rejects (the site answers 502) within a minute.
//   pnpm check:proxy https://conclave-wallet.vercel.app https://conclave-backend.up.railway.app
const [site, backend] = process.argv.slice(2);
if (!site || !backend) {
	console.error("usage: pnpm check:proxy <site origin> <backend origin>");
	process.exit(2);
}

const status = (url, init) =>
	fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }).then(
		(r) => r.status,
		(e) => `unreachable (${e.cause?.code ?? e.name})`,
	);

const checks = [
	["site /health answers", `${site}/health`, 200],
	["site /relayer/info answers", `${site}/relayer/info`, 200],
	["site ignores a visitor's own x-conclave-proxy", `${site}/health`, 200, { headers: { "x-conclave-proxy": "guess" } }],
	["backend /health refuses direct callers", `${backend}/health`, 403],
	["backend /relayer/info refuses direct callers", `${backend}/relayer/info`, 403],
];

let failed = 0;
for (const [name, url, want, init] of checks) {
	const got = await status(url, init);
	const ok = got === want;
	if (!ok) failed++;
	console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${got}${ok ? "" : ` (want ${want})`}`);
}
if (failed) {
	console.error(`${failed} check(s) failed. 403 on the site: PROXY_SECRET differs between Vercel and the backend. 502: Vercel rejected the routing config.`);
	process.exit(1);
}

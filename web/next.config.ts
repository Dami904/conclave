// Conclave's browser app. Built as a static export and served by our own server
// (src/server), which keeps the relay, the relayer, the security headers and the
// CSP. In development, `next dev` forwards those routes to that server.
import { join } from "node:path";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const BACKEND = process.env.CONCLAVE_BACKEND ?? "http://127.0.0.1:8787";
const root = join(__dirname, "..");

export default (phase: string): NextConfig => {
	const base: NextConfig = {
		reactStrictMode: true,
		poweredByHeader: false,
		// The app imports the shared core from ../src and the deployment record.
		turbopack: { root },
		outputFileTracingRoot: root,
		images: { unoptimized: true },
		// The same source gives the same files (so a build can be compared with the site: scripts/check-site.mjs).
		generateBuildId: async () => "conclave",
	};
	if (phase === PHASE_DEVELOPMENT_SERVER) {
		return {
			...base,
			async rewrites() {
				return ["/v1/:path*", "/relayer/:path*", "/pool/:path*", "/artifacts/:path*"].map((source) => ({ source, destination: `${BACKEND}${source}` }));
			},
		};
	}
	return { ...base, output: "export" };
};

// `pnpm dev`: the dev backend (Vite: relay, relayer, history copy, circuits) on
// :8787 and the app (`next dev`, web/) on :3000, which forwards to the backend.
// When either stops, or on Ctrl+C, both stop.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const bin = (path) => fileURLToPath(new URL(`../node_modules/${path}`, import.meta.url));
const children = [
	spawn(process.execPath, [bin("vite/bin/vite.js")], { cwd: root, stdio: "inherit" }),
	spawn(process.execPath, [bin("next/dist/bin/next"), "dev", "web", "--port", "3000"], {
		cwd: root,
		stdio: "inherit",
		env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
	}),
];
let stopping = false;
const stop = (code = 0) => {
	if (stopping) return;
	stopping = true;
	for (const c of children) if (c.exitCode === null) c.kill();
	process.exitCode = code;
};
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
for (const c of children) {
	c.on("error", (e) => {
		console.error("dev: could not start", e.message);
		stop(1);
	});
	c.on("exit", (code) => stop(code ?? 1));
}

// The repo rules in CONTRIBUTING.md, enforced instead of only written down.
// Checks every file a commit would contain (tracked, or not ignored) and fails (exit 1) when:
//  1. key material or proving files would be committed (.env, .ptau, .zkey, key shares, CLI identities);
//  2. RELAYER_SECRET appears in code anywhere but the server entry point (docs may name it);
//  3. a file contains something shaped like a Stellar secret key (S + 55 base32 chars);
//  4. code points at Stellar mainnet (testnet only);
//  5. a React component sets an inline style (the CSP has style-src 'self', so it would break in production);
//  6. app code inserts raw HTML (dangerouslySetInnerHTML, innerHTML/outerHTML assignment): text must go through JSX escaping.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const problems = [];
let files = [];
try {
	files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\n").filter(Boolean);
} catch {
	console.error("guardrails: run inside a git checkout");
	process.exit(1);
}

const forbiddenFile = /(^|\/)\.env(\..*)?$|\.ptau$|\.zkey$|(^|\/)share-.*\.json$|\.keyshare$|(^|\/)\.stellar\/|(^|\/)identity\/[^/]+\.toml$/;
for (const f of files) if (forbiddenFile.test(f)) problems.push(`${f}: key material or proving file would be committed`);

const SELF = "scripts/guardrails.mjs";
const text = files.filter((f) => /\.(ts|tsx|mts|cts|mjs|cjs|js|json|jsonl|sh|toml|yml|yaml|md|rs|log|txt|html|css)$|(^|\/)Dockerfile$/.test(f) && !f.startsWith("circuits/vendor/"));
const isDoc = (f) => f.endsWith(".md");
const secretKey = /\bS[A-Z2-7]{55}\b/;
const mainnet = [
	/Public Global Stellar Network ; September 2015/,
	/Networks\.PUBLIC\b/,
	/--network[ =]["']?(mainnet|public|pubnet)\b/,
	/\bNETWORK\s*[=:]\s*["']?(mainnet|public|pubnet)\b/,
	/mainnet\.sorobanrpc|\/\/horizon\.stellar\.org/,
];
for (const f of text) {
	if (f === SELF) continue;
	const body = readFileSync(f, "utf8");
	if (secretKey.test(body)) problems.push(`${f}: contains something shaped like a Stellar secret key`);
	if (isDoc(f)) continue;
	if (f !== "src/server/main.ts" && /\bRELAYER_SECRET\b/.test(body)) problems.push(`${f}: uses RELAYER_SECRET (only src/server/main.ts may read it)`);
	for (const re of mainnet) if (re.test(body)) problems.push(`${f}: refers to Stellar mainnet (${re.source}); Conclave is testnet only`);
	if (/^(web|src)\//.test(f) && /\.(ts|tsx)$/.test(f) && /dangerouslySetInnerHTML|\.(inner|outer)HTML\s*=(?!=)|insertAdjacentHTML/.test(body)) problems.push(`${f}: inserts raw HTML; render text through JSX instead`);
	if (f.endsWith(".tsx") && /\bstyle=\{/.test(body)) problems.push(`${f}: sets an inline style (style={...}); the CSP allows styles from files only`);
}

if (problems.length) {
	console.error(`guardrails: ${problems.length} problem(s)\n  ${problems.join("\n  ")}`);
	process.exit(1);
}
console.log(`guardrails: ${files.length} files checked, no problems`);

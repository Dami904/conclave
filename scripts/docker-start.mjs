// The container's entry. Hosts such as Railway mount the data volume owned by root, and the server
// must not run as root (it holds the relayer's key). So the container starts as root only long enough
// to give DATA_DIR to the unprivileged node user, drops to that user for good, then starts the server.
// Started as any other user (docker run --user, a host that runs as non-root), it just starts.
//
// The server can write to DATA_DIR, so a compromised server could plant links there for the next
// root start. Every entry is therefore re-owned with lchown (the link itself, never its target),
// a link is never walked into, a hard-linked file (whose other name may be anywhere on the same
// file system) is left as is, and DATA_DIR itself must be a plain directory.
import * as nodeFs from "node:fs";
import { dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";

// The node user of the official node images; the Dockerfile fails the build if that changes.
const NODE_UID = 1000;
const NODE_GID = 1000;
// Failures kept for the log; the rest are only counted, so a broken volume cannot use up memory.
const KEEP_FAILURES = 20;

/** The data directory to hand over: absolute, not the root, and not holding this script. */
export function checkDataDir(dir, scriptDir) {
	const norm = posix.isAbsolute(dir) ? posix.normalize(dir).replace(/\/+$/, "") || "/" : null;
	if (norm === null || norm === "/" || scriptDir === norm || scriptDir.startsWith(`${norm}/`))
		throw new Error(`refusing DATA_DIR=${dir}: it must be an absolute directory that does not hold the app`);
	return norm;
}

/**
 * Gives `dir` and everything under it to uid:gid, changing only entries that are not already theirs.
 * An entry that cannot be re-owned is recorded and skipped; only a problem with `dir` itself throws.
 */
export function handOver(dir, uid, gid, fs = nodeFs) {
	fs.mkdirSync(dir, { recursive: true });
	const top = fs.lstatSync(dir);
	if (top.isSymbolicLink() || !top.isDirectory()) throw new Error(`${dir} is not a plain directory`);
	const result = { seen: 0, changed: 0, failed: [], failedCount: 0 };
	const fail = (line) => {
		result.failedCount++;
		if (result.failed.length < KEEP_FAILURES) result.failed.push(line);
	};
	const fix = (p, st) => {
		if (st.uid === uid && st.gid === gid) return;
		if (!st.isDirectory() && !st.isSymbolicLink() && st.nlink > 1) return fail(`${p}: hard-linked, left as is`);
		fs.lchownSync(p, uid, gid);
		result.changed++;
	};
	fix(dir, top);
	const stack = [dir];
	while (stack.length > 0) {
		const d = stack.pop();
		let entries;
		try {
			entries = fs.readdirSync(d, { withFileTypes: true });
		} catch (e) {
			fail(`${d}: ${e.code ?? e.message}`);
			continue;
		}
		for (const { name } of entries) {
			const p = posix.join(d, name);
			result.seen++;
			try {
				const st = fs.lstatSync(p);
				fix(p, st);
				if (!st.isSymbolicLink() && st.isDirectory()) stack.push(p);
			} catch (e) {
				fail(`${p}: ${e.code ?? e.message}`);
			}
		}
	}
	return result;
}

/** Drops every group, then the group, then the user; stops if any id or group is still root. */
export function dropTo(uid, gid, proc = process) {
	proc.setgroups([]);
	proc.setgid(gid);
	proc.setuid(uid);
	const ids = [proc.getuid(), proc.geteuid(), proc.getgid(), proc.getegid(), ...proc.getgroups()];
	if (ids.includes(0)) throw new Error("still root after dropping privileges: not starting the server");
}

/** Hands DATA_DIR over and drops root when started as root, then loads the server. */
export async function start({ env, proc, fs, scriptDir, log, importServer }) {
	if (proc.getuid?.() === 0) {
		const dir = checkDataDir(env.DATA_DIR ?? "/data", scriptDir);
		const began = Date.now();
		const r = handOver(dir, NODE_UID, NODE_GID, fs);
		for (const f of r.failed) log(`docker-start: could not hand over ${f}`);
		if (r.failedCount > r.failed.length) log(`docker-start: ... and ${r.failedCount - r.failed.length} more`);
		log(
			`docker-start: ${dir} handed to ${NODE_UID}:${NODE_GID} (${r.seen} entries, ${r.changed} changed, ${r.failedCount} failed, ${Date.now() - began} ms)`,
		);
		dropTo(NODE_UID, NODE_GID, proc);
	}
	await importServer();
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && nodeFs.realpathSync(process.argv[1]) === nodeFs.realpathSync(self)) {
	try {
		await start({
			env: process.env,
			proc: process,
			fs: nodeFs,
			scriptDir: dirname(self).replaceAll("\\", "/"),
			log: (line) => console.error(line),
			importServer: () => import(new URL("./dist-server/main.js", import.meta.url).href),
		});
	} catch (e) {
		console.error(`docker-start: stopped: ${e?.stack ?? e}`);
		process.exit(1);
	}
}

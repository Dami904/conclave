// The container's entry. Hosts such as Railway mount the data volume owned by root, and the server
// must not run as root (it holds the relayer's key). So the container starts as root only long enough
// to give DATA_DIR to the unprivileged node user, drops to that user for good, then starts the server.
// Started as any other user (docker run --user, a host that runs as non-root), it just starts.
import { chownSync, lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Gives `dir` and everything under it to uid:gid. Links are re-owned, never followed. */
export function handOver(dir, uid, gid, fs = { chownSync, lstatSync, readdirSync }) {
	fs.chownSync(dir, uid, gid);
	const st = fs.lstatSync(dir);
	if (st.isSymbolicLink() || !st.isDirectory()) return;
	for (const name of fs.readdirSync(dir)) handOver(join(dir, name).replaceAll("\\", "/"), uid, gid, fs);
}

/** Drops every group, then the group, then the user; stops if still root afterwards. */
export function dropTo(uid, gid, proc = process) {
	proc.setgroups([]);
	proc.setgid(gid);
	proc.setuid(uid);
	if (proc.getuid() === 0) throw new Error("still root after dropping privileges: not starting the server");
}

// The node user of the official node images.
const NODE_UID = 1000;
const NODE_GID = 1000;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	if (process.getuid?.() === 0) {
		handOver(process.env.DATA_DIR ?? "/data", NODE_UID, NODE_GID);
		dropTo(NODE_UID, NODE_GID);
	}
	await import(new URL("./dist-server/main.js", import.meta.url).href);
}

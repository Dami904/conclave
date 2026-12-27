// The container's entry: hosts such as Railway mount the data volume owned by root, so the container
// starts as root only to give DATA_DIR to the unprivileged node user, then drops to it for good.
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { dropTo, handOver } from "../scripts/docker-start.mjs";

function fakeFs(tree: Record<string, "dir" | "file" | "link">) {
	const chowned: string[] = [];
	return {
		chowned,
		fs: {
			chownSync: (p: string, uid: number, gid: number) => void chowned.push(`${p}:${uid}:${gid}`),
			lstatSync: (p: string) => ({ isDirectory: () => tree[p] === "dir", isSymbolicLink: () => tree[p] === "link" }),
			readdirSync: (p: string) =>
				Object.keys(tree)
					.filter((k) => k.startsWith(`${p}/`) && !k.slice(p.length + 1).includes("/"))
					.map((k) => k.slice(p.length + 1)),
		},
	};
}

describe("docker start", () => {
	it("gives the data directory and everything in it to the user, without following links", () => {
		const { fs, chowned } = fakeFs({ "/data": "dir", "/data/relay": "dir", "/data/relay/a.json": "file", "/data/pool.json": "file", "/data/out": "link" });
		handOver("/data", 1000, 1000, fs);
		expect(chowned.sort()).toEqual(["/data/out:1000:1000", "/data/pool.json:1000:1000", "/data/relay/a.json:1000:1000", "/data/relay:1000:1000", "/data:1000:1000"].sort());
	});

	it("drops groups, then the group, then the user", () => {
		const calls: string[] = [];
		let uid = 0;
		const proc = {
			setgroups: (g: number[]) => void calls.push(`groups ${g.join(",")}`),
			setgid: (g: number) => void calls.push(`gid ${g}`),
			setuid: (u: number) => {
				calls.push(`uid ${u}`);
				uid = u;
			},
			getuid: () => uid,
		};
		dropTo(1000, 1000, proc);
		expect(calls).toEqual(["groups ", "gid 1000", "uid 1000"]);
	});

	it("refuses to go on if it is still root afterwards", () => {
		const proc = { setgroups: () => {}, setgid: () => {}, setuid: () => {}, getuid: () => 0 };
		expect(() => dropTo(1000, 1000, proc)).toThrow(/still root/);
	});
});

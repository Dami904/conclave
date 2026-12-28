// The container's entry: hosts such as Railway mount the data volume owned by root, so the container
// starts as root only to give DATA_DIR to the unprivileged node user, then drops to it for good.
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { checkDataDir, dropTo, handOver, start } from "../scripts/docker-start.mjs";

type Kind = "dir" | "file" | "link";
type Entry = { kind: Kind; uid: number; gid: number; nlink?: number };

/** A fake file system with only the calls handOver may make: no chownSync, so following a link fails. */
function fakeFs(tree: Record<string, Kind | Entry>, opts: { failOn?: string | RegExp } = {}) {
	const t: Record<string, Entry> = {};
	for (const [p, v] of Object.entries(tree)) t[p] = typeof v === "string" ? { kind: v, uid: 0, gid: 0 } : v;
	const chowned: string[] = [];
	const made: string[] = [];
	const err = (code: string, p: string) => Object.assign(new Error(`${code} ${p}`), { code });
	return {
		chowned,
		made,
		fs: {
			mkdirSync: (p: string) => {
				if (!t[p]) {
					made.push(p);
					t[p] = { kind: "dir", uid: 0, gid: 0 };
				}
			},
			lchownSync: (p: string, uid: number, gid: number) => {
				if (typeof opts.failOn === "string" ? p === opts.failOn : opts.failOn?.test(p)) throw err("EPERM", p);
				chowned.push(p);
				Object.assign(t[p] ?? {}, { uid, gid });
			},
			lstatSync: (p: string) => {
				const e = t[p];
				if (!e) throw err("ENOENT", p);
				return { uid: e.uid, gid: e.gid, nlink: e.nlink ?? (e.kind === "dir" ? 2 : 1), isDirectory: () => e.kind === "dir", isSymbolicLink: () => e.kind === "link" };
			},
			// Lists children whatever the entry is, so a walk into a link would show up.
			readdirSync: (p: string) =>
				Object.keys(t)
					.filter((k) => k.startsWith(`${p}/`) && !k.slice(p.length + 1).includes("/"))
					.map((k) => ({ name: k.slice(p.length + 1) })),
		},
	};
}

describe("handing the data directory over", () => {
	it("re-owns every entry with lchown, links themselves included, and never walks into a link", () => {
		const { fs, chowned } = fakeFs({
			"/data": "dir",
			"/data/relay": "dir",
			"/data/relay/a.json": "file",
			"/data/out": "link",
			"/data/out/inside": "file",
		});
		const r = handOver("/data", 1000, 1000, fs);
		expect(chowned.sort()).toEqual(["/data", "/data/out", "/data/relay", "/data/relay/a.json"]);
		expect(r.failed).toEqual([]);
	});

	it("skips entries that already belong to the user", () => {
		const { fs, chowned } = fakeFs({
			"/data": { kind: "dir", uid: 1000, gid: 1000 },
			"/data/a.json": { kind: "file", uid: 1000, gid: 1000 },
			"/data/b.json": "file",
		});
		const r = handOver("/data", 1000, 1000, fs);
		expect(chowned).toEqual(["/data/b.json"]);
		expect(r).toMatchObject({ seen: 2, changed: 1 });
	});

	it("records an entry it cannot re-own and carries on", () => {
		const { fs, chowned } = fakeFs({ "/data": "dir", "/data/a.json": "file", "/data/b.json": "file" }, { failOn: "/data/a.json" });
		const r = handOver("/data", 1000, 1000, fs);
		expect(chowned.sort()).toEqual(["/data", "/data/b.json"]);
		expect(r.failed).toEqual(["/data/a.json: EPERM"]);
	});

	it("refuses a data directory that is a link, and changes nothing", () => {
		const { fs, chowned } = fakeFs({ "/data": "link" });
		expect(() => handOver("/data", 1000, 1000, fs)).toThrow(/not a plain directory/);
		expect(chowned).toEqual([]);
	});

	it("creates a missing data directory", () => {
		const { fs, made, chowned } = fakeFs({});
		handOver("/data", 1000, 1000, fs);
		expect(made).toEqual(["/data"]);
		expect(chowned).toEqual(["/data"]);
	});

	it("leaves a hard-linked file alone, since its other name may be outside the volume", () => {
		const { fs, chowned } = fakeFs({ "/data": "dir", "/data/twin": { kind: "file", uid: 0, gid: 0, nlink: 2 }, "/data/ok": "file" });
		const r = handOver("/data", 1000, 1000, fs);
		expect(chowned.sort()).toEqual(["/data", "/data/ok"]);
		expect(r.failed).toEqual(["/data/twin: hard-linked, left as is"]);
	});

	it("keeps only the first 20 failures but counts them all", () => {
		const tree: Record<string, Kind> = { "/data": "dir" };
		for (let i = 0; i < 50; i++) tree[`/data/f${i}`] = "file";
		const { fs } = fakeFs(tree, { failOn: /\/data\/f/ });
		const r = handOver("/data", 1000, 1000, fs);
		expect(r.failed.length).toBe(20);
		expect(r.failedCount).toBe(50);
	});

	it("keeps backslashes in names", () => {
		const { fs, chowned } = fakeFs({ "/data": "dir", "/data/a\\b": "file" });
		handOver("/data", 1000, 1000, fs);
		expect(chowned).toContain("/data/a\\b");
	});
});

describe("choosing the data directory", () => {
	it("refuses the root, relative paths and anything holding the start script", () => {
		expect(() => checkDataDir("/", "/app")).toThrow(/refusing/);
		expect(() => checkDataDir("data", "/app")).toThrow(/refusing/);
		expect(() => checkDataDir("/app", "/app")).toThrow(/refusing/);
		expect(() => checkDataDir("/app/", "/app")).toThrow(/refusing/);
		expect(checkDataDir("/data/", "/app")).toBe("/data");
		expect(checkDataDir("/application", "/app")).toBe("/application");
	});
});

function fakeProc(start = 0, { stuck = false } = {}) {
	const ids = { uid: start, euid: start, gid: start, egid: start, groups: start === 0 ? [0] : [] };
	const calls: string[] = [];
	return {
		calls,
		proc: {
			setgroups: (g: number[]) => {
				calls.push(`groups ${g.join(",")}`);
				if (!stuck) ids.groups = g;
			},
			setgid: (g: number) => {
				calls.push(`gid ${g}`);
				if (!stuck) Object.assign(ids, { gid: g, egid: g });
			},
			setuid: (u: number) => {
				calls.push(`uid ${u}`);
				if (!stuck) Object.assign(ids, { uid: u, euid: u });
			},
			getuid: () => ids.uid,
			geteuid: () => ids.euid,
			getgid: () => ids.gid,
			getegid: () => ids.egid,
			getgroups: () => ids.groups,
		},
	};
}

describe("dropping root", () => {
	it("drops groups, then the group, then the user", () => {
		const { proc, calls } = fakeProc();
		dropTo(1000, 1000, proc);
		expect(calls).toEqual(["groups ", "gid 1000", "uid 1000"]);
	});

	it("refuses to go on if any id or group is still root afterwards", () => {
		expect(() => dropTo(1000, 1000, fakeProc(0, { stuck: true }).proc)).toThrow(/still root/);
		const { proc } = fakeProc();
		expect(() => dropTo(1000, 1000, { ...proc, getegid: () => 0 })).toThrow(/still root/);
		const { proc: p2 } = fakeProc();
		expect(() => dropTo(1000, 1000, { ...p2, getgroups: () => [0] })).toThrow(/still root/);
	});
});

describe("starting", () => {
	const quiet = () => {};

	it("as root: hands over, drops, and only then loads the server", async () => {
		const order: string[] = [];
		const { fs } = fakeFs({ "/data": "dir" });
		const { proc } = fakeProc();
		const spyFs = {
			...fs,
			lchownSync: (p: string, u: number, g: number) => {
				order.push("handOver");
				fs.lchownSync(p, u, g);
			},
		};
		const spyProc = {
			...proc,
			setuid: (u: number) => {
				order.push("drop");
				proc.setuid(u);
			},
		};
		await start({
			env: {},
			proc: spyProc,
			fs: spyFs,
			scriptDir: "/app",
			log: quiet,
			importServer: async () => void order.push(`server as ${spyProc.getuid()}`),
		});
		expect(order).toEqual(["handOver", "drop", "server as 1000"]);
	});

	it("does not load the server when the hand-over fails", async () => {
		let loaded = false;
		const { fs } = fakeFs({ "/data": "link" });
		const run = start({ env: {}, proc: fakeProc().proc, fs, scriptDir: "/app", log: quiet, importServer: async () => {
				loaded = true;
			} });
		await expect(run).rejects.toThrow();
		expect(loaded).toBe(false);
	});

	it("does not load the server when it cannot leave root", async () => {
		let loaded = false;
		const { fs } = fakeFs({ "/data": "dir" });
		const proc = fakeProc(0, { stuck: true }).proc;
		const run = start({ env: {}, proc, fs, scriptDir: "/app", log: quiet, importServer: async () => {
				loaded = true;
			} });
		await expect(run).rejects.toThrow(/still root/);
		expect(loaded).toBe(false);
	});

	it("not as root: touches nothing and just loads the server", async () => {
		const { fs, chowned } = fakeFs({ "/data": "dir" });
		const { proc, calls } = fakeProc(1000);
		let loaded = false;
		await start({ env: {}, proc, fs, scriptDir: "/app", log: quiet, importServer: async () => {
				loaded = true;
			} });
		expect({ loaded, chowned, calls }).toEqual({ loaded: true, chowned: [], calls: [] });
	});

	it("logs what it handed over", async () => {
		const lines: string[] = [];
		const { fs } = fakeFs({ "/data": "dir", "/data/a": "file" }, { failOn: "/data/a" });
		await start({
			env: { DATA_DIR: "/data" },
			proc: fakeProc().proc,
			fs,
			scriptDir: "/app",
			log: (l: string) => lines.push(l),
			importServer: async () => {},
		});
		expect(lines.join("\n")).toMatch(/could not hand over \/data\/a: EPERM/);
		expect(lines.join("\n")).toMatch(/\/data handed to 1000:1000 \(1 entries, 1 changed, 1 failed/);
	});
});

// Every font the app bundles ships with its licence and a line in NOTICES.txt, and the app serves no uncredited pictures.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const layout = readFileSync("web/app/layout.tsx", "utf8");
const fonts = [...new Set([...layout.matchAll(/@fontsource\/([a-z0-9-]+)\//g)].map((m) => m[1]!))];
const notices = readFileSync("web/public/licenses/NOTICES.txt", "utf8");

describe("font licences", () => {
	it("finds the fonts the app imports", () => {
		expect(fonts.length).toBeGreaterThan(0);
	});

	it.each(fonts)("%s has its licence file and a NOTICES line", (font) => {
		const file = `font-${font}-OFL-1.1.txt`;
		expect(existsSync(`web/public/licenses/${file}`)).toBe(true);
		expect(readFileSync(`web/public/licenses/${file}`, "utf8")).toMatch(/Copyright/);
		expect(notices).toContain(file);
	});
});

describe("bundled library licences", () => {
	it.each(["frost-babyjubjub-MIT.txt", "noble-MIT.txt", "qrcode-generator-MIT.txt"])("%s ships, with a copyright line, and NOTICES names it", (file) => {
		expect(readFileSync(`web/public/licenses/${file}`, "utf8")).toMatch(/Copyright \(c\)/);
		expect(notices).toContain(file);
	});

	it("every MIT runtime dependency of the page has its notice file", () => {
		const deps = Object.keys(JSON.parse(readFileSync("package.json", "utf8")).dependencies ?? {});
		const covered: Record<string, string> = { "qrcode-generator": "qrcode-generator-MIT.txt", "@noble/hashes": "noble-MIT.txt", "@noble/ciphers": "noble-MIT.txt", "@noble/curves": "noble-MIT.txt", "@noble/post-quantum": "noble-MIT.txt" };
		for (const d of deps.filter((d) => d in covered)) expect(existsSync(`web/public/licenses/${covered[d]}`)).toBe(true);
		// Every noble package shipped is listed, so a new one cannot slip in without its notice.
		expect(deps.filter((d) => d.startsWith("@noble/") && !(d in covered))).toEqual([]);
		expect(deps).toContain("qrcode-generator");
	});
});

describe("pictures", () => {
	it("serves no raster or third-party picture: the only image is the app's own SVG icon", () => {
		const walk = (dir: string): string[] =>
			readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
		const images = walk("web/public").filter((f) => /\.(webp|png|jpe?g|gif|avif|svg)$/i.test(f));
		expect(images).toEqual(["web/public/icon.svg"]);
	});
});

describe("Conclave's own licence", () => {
	it("is MIT in the LICENSE file, package.json, and the notices the app serves", () => {
		expect(readFileSync("LICENSE", "utf8")).toMatch(/^MIT License\n\nCopyright \(c\) 2026 Dami904\n/);
		expect(JSON.parse(readFileSync("package.json", "utf8")).license).toBe("MIT");
		expect(readFileSync("web/public/licenses/conclave-MIT.txt", "utf8")).toBe(readFileSync("LICENSE", "utf8"));
		expect(notices).toMatch(/The app's own code is MIT \(conclave-MIT\.txt\)/);
	});

	it("leaves the code adapted from Stellar Private Payments under Apache-2.0", () => {
		for (const f of ["contracts/LICENSE", "circuits/vendor/spp/LICENSE"]) expect(readFileSync(f, "utf8")).toMatch(/Apache License\s+Version 2\.0/);
		expect(readFileSync("contracts/Cargo.toml", "utf8")).toMatch(/license = "Apache-2.0"/);
		// The circuit adapted from theirs says so in its header (a comment change would change the circuit files' source).
		expect(readFileSync("circuits/src/groupTransaction.circom", "utf8")).toMatch(/Adapted from Stellar Private Payments' transaction\.circom \(Nethermind,\n\/\/ Apache-2\.0/);
		expect(existsSync("web/public/licenses/Apache-2.0.txt")).toBe(true);
	});
});

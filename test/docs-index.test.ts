// The docs' table of contents and search: every article reachable, search finds by meaning words.
import { describe, expect, it } from "vitest";
import { DOCS, docBySlug, searchDocs } from "../web/lib/docsIndex";

describe("docs index", () => {
	it("has unique articles and section anchors", () => {
		const slugs = DOCS.map((d) => d.slug);
		expect(new Set(slugs).size).toBe(slugs.length);
		for (const d of DOCS) {
			expect(d.slug).toMatch(/^[a-z-]+$/);
			const ids = d.sections.map((s) => s.id);
			expect(new Set(ids).size, d.slug).toBe(ids.length);
		}
		expect(DOCS.some((d) => d.audience === "use") && DOCS.some((d) => d.audience === "build")).toBe(true);
		expect(docBySlug("security")?.title).toBeTruthy();
		expect(docBySlug("nope")).toBeUndefined();
	});

	it("finds articles by title, section and keyword, needing every word", () => {
		expect(searchDocs("").length).toBe(DOCS.length);
		expect(searchDocs("lost device")[0]?.slug).toBe("security");
		expect(searchDocs("USDC").map((d) => d.slug)).toContain("receiving");
		expect(searchDocs("trustline").map((d) => d.slug)).toContain("receiving");
		expect(searchDocs("groth16")[0]?.slug).toBe("inside");
		expect(searchDocs("xyzzy")).toEqual([]);
		expect(searchDocs("repair xyzzy")).toEqual([]);
	});
});

describe("docs articles", () => {
	it("give every listed section a body, and nothing the index does not list", async () => {
		// A TSX module: typechecked with the web project (tsc -p web), so it is loaded here without types.
		const path: string = "../web/components/docs/articles";
		const { ARTICLES } = (await import(/* @vite-ignore */ path)) as { ARTICLES: Record<string, Record<string, unknown>> };
		for (const d of DOCS) {
			const body = ARTICLES[d.slug];
			expect(body, d.slug).toBeTruthy();
			expect(Object.keys(body!).sort(), d.slug).toEqual(d.sections.map((s) => s.id).sort());
		}
		expect(Object.keys(ARTICLES).sort()).toEqual(DOCS.map((d) => d.slug).sort());
	});
});

describe("docs numbers", () => {
	it("print amounts in whole units, never the raw smallest-unit bigint", async () => {
		const path: string = "../web/components/docs/articles";
		const { ARTICLES } = (await import(/* @vite-ignore */ path)) as { ARTICLES: Record<string, Record<string, unknown>> };
		const { renderToStaticMarkup } = await import("react-dom/server");
		const { createElement, Fragment } = await import("react");
		const html = renderToStaticMarkup(createElement(Fragment, null, ARTICLES.receiving!.add as never));
		expect(html).toContain("100 XLM");
		expect(html).toContain("100 USDC");
		expect(html).not.toMatch(/\d{7,}/);
	});
});

describe("landing questions", () => {
	it("finds every question the landing page picks in the docs' own list, so none silently drops out", async () => {
		const path: string = "../web/components/LandingSections";
		const { FAQ_PICKS, faqPicks } = (await import(/* @vite-ignore */ path)) as { FAQ_PICKS: string[]; faqPicks: () => [string, string][] };
		expect(FAQ_PICKS.length).toBeGreaterThan(0);
		expect(faqPicks().map(([q]) => q)).toEqual(FAQ_PICKS);
	});
});

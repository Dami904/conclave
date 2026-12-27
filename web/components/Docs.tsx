"use client";
// The docs: a help-centre home (a question, search, an audience switch, colour-block topic cards) and a reading view
// (sections on the left, the article, "On this page" on the right). Public: no wallet needed, open on a locked device.
import { useEffect, useMemo, useState } from "react";
import { type Audience, DOCS, type DocMeta, docBySlug, searchDocs } from "../lib/docsIndex";
import { Wordmark } from "./Art";
import { ARTICLES } from "./docs/articles";

/** The hash is the app's route, so in-page jumps scroll instead of changing it. */
const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

function DocsBar() {
	return (
		<header className="docs-bar">
			<Wordmark />
			<nav aria-label="Docs">
				<a href="#docs">Docs</a>
				<a href="#docs/questions">Questions</a>
				<a className="button secondary" href="/">
					Open Conclave
				</a>
			</nav>
		</header>
	);
}

export function Docs({ slug }: { slug?: string }) {
	// Braces matter: newer browsers return a Promise from scrollTo, and an effect may only return a clean-up function.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new article (slug) starts at the top of the page.
	useEffect(() => {
		window.scrollTo(0, 0);
	}, [slug]);
	const doc = slug ? docBySlug(slug) : undefined;
	return (
		<div className="docs">
			<DocsBar />
			{!slug ? <DocsHome /> : doc ? <Article key={doc.slug} doc={doc} /> : <MissingArticle />}
			<footer className="docs-foot">
				<p>
					Stellar testnet only · not audited ·{" "}
					<a href="/licenses/NOTICES.txt">Licences</a>
				</p>
			</footer>
		</div>
	);
}

function DocsHome() {
	const [query, setQuery] = useState("");
	const [audience, setAudience] = useState<Audience>("use");
	const found = useMemo(() => searchDocs(query), [query]);
	const shown = query ? found : DOCS.filter((d) => d.audience === audience);
	return (
		<main className="docs-home">
			<section className="docs-hero">
				<p className="eyebrow">The Conclave docs</p>
				<h1>What would you like to know?</h1>
				<search>
				<form
					className="docs-search"
					onSubmit={(e) => {
						e.preventDefault();
						if (found[0]) location.hash = `docs/${found[0].slug}`;
					}}
				>
					<label className="sr-only" htmlFor="docs-q">
						Search the docs
					</label>
					<input id="docs-q" type="search" placeholder="Search: approvals, a lost device, USDC, the proof…" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
					<button type="submit" aria-label="Open the best match">
						Search
					</button>
				</form>
				</search>
			</section>
			<section className="docs-topics" aria-label={query ? "Search results" : "Topics"}>
				<div className="docs-topics-head">
					{query ? (
						<h2 aria-live="polite">{found.length ? `${found.length} ${found.length === 1 ? "article" : "articles"} for “${query}”` : `Nothing found for “${query}”`}</h2>
					) : (
						<>
							<fieldset className="pill-switch">
								<legend className="sr-only">Who the docs are for</legend>
								<button type="button" aria-pressed={audience === "use"} onClick={() => setAudience("use")}>
									Using Conclave
								</button>
								<button type="button" aria-pressed={audience === "build"} onClick={() => setAudience("build")}>
									How it's built
								</button>
							</fieldset>
							<h2>{audience === "use" ? "For members" : "For the curious and the careful"}</h2>
						</>
					)}
				</div>
				{shown.length ? (
					<ul className="topic-grid">
						{shown.map((d, k) => (
							<li key={d.slug}>
								<TopicCard doc={d} tone={k % 4} />
							</li>
						))}
					</ul>
				) : (
					<p className="muted">
						Try fewer words, or browse the <a href="#docs/questions">questions</a>.
					</p>
				)}
			</section>
		</main>
	);
}

/** A topic card; tone cycles the four block colours so a grid reads as a bento. */
function TopicCard({ doc, tone }: { doc: DocMeta; tone: number }) {
	return (
		<a className={`topic-card tone-${tone}`} href={`#docs/${doc.slug}`}>
			<span className="topic-body">
				<b>{doc.title}</b>
				<span>{doc.summary}</span>
			</span>
		</a>
	);
}

function Article({ doc }: { doc: DocMeta }) {
	const body = ARTICLES[doc.slug] ?? {};
	const [here, setHere] = useState(doc.sections[0]?.id);
	// Mark the section being read in "On this page".
	useEffect(() => {
		if (typeof IntersectionObserver === "undefined") return;
		const seen = new IntersectionObserver(
			(entries) => {
				const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
				if (top) setHere(top.target.id.replace(/^s-/, ""));
			},
			{ rootMargin: "-15% 0px -70% 0px" },
		);
		for (const s of doc.sections) {
			const el = document.getElementById(`s-${s.id}`);
			if (el) seen.observe(el);
		}
		return () => seen.disconnect();
	}, [doc]);
	const group = DOCS.filter((d) => d.audience === doc.audience);
	const at = group.findIndex((d) => d.slug === doc.slug);
	const next = group[at + 1];
	return (
		<div className="docs-read">
			<nav className="docs-side" aria-label="Articles">
				<p className="eyebrow">{doc.audience === "use" ? "Using Conclave" : "How it's built"}</p>
				<ul>
					{group.map((d) => (
						<li key={d.slug}>
							<a href={`#docs/${d.slug}`} aria-current={d.slug === doc.slug ? "page" : undefined}>
								{d.title}
							</a>
						</li>
					))}
				</ul>
				<p className="eyebrow">{doc.audience === "use" ? "How it's built" : "Using Conclave"}</p>
				<ul>
					{DOCS.filter((d) => d.audience !== doc.audience).map((d) => (
						<li key={d.slug}>
							<a href={`#docs/${d.slug}`}>{d.title}</a>
						</li>
					))}
				</ul>
			</nav>
			<article className="docs-article">
				<p className="crumbs">
					<a href="#docs">Docs</a> <span aria-hidden="true">/</span> {doc.audience === "use" ? "Using Conclave" : "How it's built"}
				</p>
				<h1>{doc.title}</h1>
				<p className="lede">{doc.summary}</p>
				{doc.sections.map((s) => (
					<section key={s.id} id={`s-${s.id}`} className="docs-section">
						<h2>{s.title}</h2>
						{body[s.id]}
					</section>
				))}
				{next ? (
					<a className="docs-next" href={`#docs/${next.slug}`}>
						<span className="eyebrow">Next</span>
						<b>{next.title}</b>
					</a>
				) : null}
			</article>
			<aside className="docs-toc" aria-label="On this page">
				<p className="eyebrow">On this page</p>
				<ul>
					{doc.sections.map((s) => (
						<li key={s.id}>
							<button type="button" className={here === s.id ? "here" : ""} aria-current={here === s.id ? "location" : undefined} onClick={() => jump(`s-${s.id}`)}>
								{s.title}
							</button>
						</li>
					))}
				</ul>
			</aside>
		</div>
	);
}

function MissingArticle() {
	return (
		<main className="docs-missing">
			<div>
				<h1>No article by that name</h1>
				<p>
					It may have moved. Start from the <a href="#docs">docs home</a>, or search there.
				</p>
			</div>
		</main>
	);
}

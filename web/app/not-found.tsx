// Served by the hosted server for any page address it does not know (dist/404.html), with status 404.
export const metadata = { title: "Page not found · Conclave" };

export default function NotFound() {
	return (
		<main className="lost">
			<header className="page-head">
				<h1>Page not found</h1>
			</header>
			<div className="card">
				<p>
					Conclave lives at one address; its pages come after a <code>#</code>, such as an invite link's <code>#join=…</code>. This address has
					nothing behind it. If someone sent you a link, ask them to send it again, whole.
				</p>
				<div className="actions">
					<a className="button" href="/">
						Back to Conclave
					</a>
					<a className="button secondary" href="/#docs/questions">
						Questions
					</a>
				</div>
			</div>
		</main>
	);
}

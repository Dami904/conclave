// Conclave's marks, all SVG: the logo (a C around a keyhole), a seal per member,
// a badge per wallet (drawn from its id, so every device shows the same one) and
// the banner for a sent payment. No inline styles: colours are SVG attributes or
// classes (CSP style-src 'self').
import type { ReactNode } from "react";

/** A stable small hash of a string (FNV-1a). Display only. */
function hash(s: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

export type SealState = "pressed" | "signed" | "waiting" | "blank";

/** A member's seal: filled once they approved, with a green tick once they signed. */
export function Seal({ letter, state, label }: { letter: string; state: SealState; label?: string }) {
	const cls = state === "signed" ? "pressed" : state;
	return (
		<svg className={`seal ${cls}`} viewBox="0 0 50 50" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
			<circle className="wax" cx="25" cy="25" r="22" />
			<text className="letter" x="25" y="25" textAnchor="middle" dominantBaseline="central">
				{/^Seat \d+$/.test(letter) ? letter.slice(5) : letter.slice(0, 1).toUpperCase()}
			</text>
			{state === "signed" ? (
				<g>
					<circle className="mark" cx="40" cy="40" r="8" />
					<path className="tick" d="M36.5 40 l2.4 2.4 l4.6 -4.8" />
				</g>
			) : null}
		</svg>
	);
}

const BADGE_COLOURS = ["#5B3DF5", "#0E7C66", "#E0532F", "#16123A", "#2563EB", "#9D2F8F"];
const BADGE = "M18 4 H46 A14 14 0 0 1 60 18 V54 A14 14 0 0 1 46 68 H18 A14 14 0 0 1 4 54 V18 A14 14 0 0 1 18 4 Z";

/** One of six simple marks, in a 64x72 box. */
function Mark({ kind }: { kind: number }) {
	switch (kind) {
		case 0: // a cross
			return <path className="mark-line" d="M32 16 V56 M18 32 H46" />;
		case 1: // a key
			return (
				<g>
					<circle className="mark-line" cx="32" cy="22" r="7" />
					<path className="mark-line" d="M32 29 V56 M32 46 H39 M32 52 H37" />
				</g>
			);
		case 2: // a star of six points
			return <polygon className="mark-fill" points="32,14 36.5,26 49,26 39,34 43,47 32,39 21,47 25,34 15,26 27.5,26" />;
		case 3: // a chevron
			return <path className="mark-line" d="M14 48 L32 26 L50 48" />;
		case 4: // a tower
			return <path className="mark-fill" d="M22 54 V28 H26 V22 H30 V28 H34 V22 H38 V28 H42 V54 H35 V44 C35 40 29 40 29 44 V54 Z" />;
		default: // a diagonal cross
			return <path className="mark-line" d="M18 18 L46 50 M46 18 L18 50" />;
	}
}

/** A wallet's badge: the same id always draws the same colour and mark, on every device. */
export function WalletBadge({ id, label }: { id: string; label?: string }) {
	const h = hash(id);
	const field = BADGE_COLOURS[h % BADGE_COLOURS.length]!;
	const mark = (h >>> 8) % 6;
	const shade = (h >>> 16) % 3; // plain, a darker right half, or a lighter top band
	return (
		<svg className="wallet-badge" viewBox="0 0 64 72" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
			<path d={BADGE} fill={field} />
			{shade === 1 ? <path d="M32 4 H46 A14 14 0 0 1 60 18 V54 A14 14 0 0 1 46 68 H32 Z" fill="#000" opacity="0.16" /> : null}
			{shade === 2 ? <path d="M18 4 H46 A14 14 0 0 1 60 18 V24 H4 V18 A14 14 0 0 1 18 4 Z" fill="#fff" opacity="0.14" /> : null}
			<Mark kind={mark} />
		</svg>
	);
}

/** A sent payment: a short title, then what went out. */
export function Sent({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className="sent" role="status">
			<svg className="sent-icon" viewBox="0 0 40 40" aria-hidden="true">
				<circle cx="20" cy="20" r="18" />
				<path d="M12 20.5 l5.5 5.5 l10.5 -11" />
			</svg>
			<div>
				<p className="sent-title">{title}</p>
				{children}
			</div>
		</div>
	);
}

/** The logo: a C around a keyhole, a wallet that opens only together. */
export function LogoMark() {
	return (
		<svg className="logo-mark" viewBox="0 0 132 132" aria-hidden="true">
			<path className="logo-c" d="M104 38A46 46 0 1 0 104 94" />
			<circle className="logo-key" cx="66" cy="58" r="11" />
			<path className="logo-key" d="M60 64h12l4 22H56z" />
		</svg>
	);
}

/** The wordmark: the logo and the name. */
export function Wordmark({ href = "/" }: { href?: string }) {
	return (
		<a className="wordmark" href={href}>
			<LogoMark />
			Conclave
		</a>
	);
}

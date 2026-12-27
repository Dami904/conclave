"use client";
// A QR code drawn as one SVG path (no inline styles, no raw HTML).
import { useMemo } from "react";
import { qrMatrix } from "../../src/core/payRequest";

export function Qr({ text, label }: { text: string; label: string }) {
	const drawn = useMemo(() => {
		let m: boolean[][];
		try {
			m = qrMatrix(text);
		} catch (e) {
			return { error: e instanceof Error ? e.message : String(e) };
		}
		const quiet = 4;
		let path = "";
		m.forEach((row, y) => {
			let x = 0;
			while (x < row.length) {
				if (!row[x]) {
					x++;
					continue;
				}
				const start = x;
				while (x < row.length && row[x]) x++;
				path += `M${start + quiet} ${y + quiet}h${x - start}v1h${start - x}z`;
			}
		});
		return { size: m.length + quiet * 2, d: path };
	}, [text]);
	if ("error" in drawn) return <p className="muted">{drawn.error}</p>;
	const { size, d } = drawn;
	return (
		<svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
			<rect className="qr-light" width={size} height={size} />
			<path className="qr-dark" d={d} />
		</svg>
	);
}

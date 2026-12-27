// Members' names, from their own seat claims on the relay.
import type { Doc } from "../../src/core/setup";

export function memberNames(docs: readonly Doc[]): Map<number, string> {
	const names = new Map<number, string>();
	for (const d of docs) {
		const m = /^seat\/(\d+)$/.exec(d.path);
		if (m && Number(m[1]) === d.by && !names.has(d.by)) names.set(d.by, String((d.body as { name?: unknown })?.name ?? `Seat ${d.by}`).slice(0, 24));
	}
	return names;
}

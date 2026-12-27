/** JSON with object keys sorted, so equal values compare equal whatever order they were built in. */
export const canonical = (v: unknown): string =>
	JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

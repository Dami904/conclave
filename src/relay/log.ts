// Small structured JSON logger. Never log document bodies or access keys.
export interface Logger {
	info(msg: string, fields?: Record<string, unknown>): void;
	error(msg: string, fields?: Record<string, unknown>): void;
}

function serialize(fields: Record<string, unknown> = {}) {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(fields)) out[k] = v instanceof Error ? { name: v.name, message: v.message, stack: v.stack } : v;
	return out;
}

export const consoleLogger: Logger = {
	info: (msg, fields) => console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", msg, ...serialize(fields) })),
	error: (msg, fields) => console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg, ...serialize(fields) })),
};

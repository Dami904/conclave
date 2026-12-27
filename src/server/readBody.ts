// Reads a request body up to `limit` bytes. Returns undefined, without reading
// further, as soon as the declared or actual size passes the limit, so one huge
// upload cannot exhaust the server's memory.
export async function readCapped(body: AsyncIterable<Uint8Array>, declaredLength: string | undefined, limit: number): Promise<Buffer | undefined> {
	if (Number(declaredLength ?? "0") > limit) return undefined;
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const c of body) {
		size += c.length;
		if (size > limit) return undefined;
		chunks.push(Buffer.from(c));
	}
	return Buffer.concat(chunks);
}

// Prints a Soroban transaction's declared resources and charged fees:
//   node scripts/tx-cost.mjs <hash>...
const RPC = "https://soroban-testnet.stellar.org";
const call = async (method, params) =>
	(await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;
const xlm = (n) => (Number(n) / 1e7).toFixed(2);
/** First value under `key` anywhere in a JSON tree. */
const find = (o, key) => {
	if (o && typeof o === "object") {
		if (key in o) return o[key];
		for (const v of Object.values(o)) { const r = find(v, key); if (r !== undefined) return r; }
	}
	return undefined;
};

/** The object that holds `key`. */
const findParent = (o, key) => {
	if (o && typeof o === "object") {
		if (key in o) return o;
		for (const v of Object.values(o)) { const r = findParent(v, key); if (r !== undefined) return r; }
	}
	return undefined;
};
const sorobanMetaExt = (meta) => {
	const v = meta?.v4 ?? meta?.v3;
	return v?.soroban_meta?.ext?.v1;
};

for (const hash of process.argv.slice(2)) {
	const t = await call("getTransaction", { hash, xdrFormat: "json" });
	if (t.status !== "SUCCESS") { console.log(hash.slice(0, 12), t.status); continue; }
	const sd = find(t.envelopeJson, "resources") && findParent(t.envelopeJson, "resources");
	const r = sd.resources;
	const kinds = {};
	for (const k of [...r.footprint.read_only, ...r.footprint.read_write]) { const n = Object.keys(k)[0]; kinds[n] = (kinds[n] ?? 0) + 1; }
	console.log(hash.slice(0, 12), {
		instructions: r.instructions, diskReadBytes: r.disk_read_bytes ?? r.read_bytes, writeBytes: r.write_bytes,
		readOnly: r.footprint.read_only.length, readWrite: r.footprint.read_write.length, declaredResourceFee: xlm(sd.resource_fee),
	});
	console.log("  footprint", kinds);
	const ext = sorobanMetaExt(t.resultMetaJson);
	if (ext) console.log("  charged: non-refundable", xlm(ext.total_non_refundable_resource_fee_charged), "refundable", xlm(ext.total_refundable_resource_fee_charged), "rent", xlm(ext.rent_fee_charged));
	console.log("  total charged", xlm(t.resultJson.fee_charged));
}

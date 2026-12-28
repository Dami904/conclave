// The backend answers only requests that came through the site (Vercel adds a secret header), so the
// backend's own address cannot be used to get around the per-visitor rate limit.
import { describe, expect, it } from "vitest";
import { fromSite } from "../src/server/app";

const SECRET = "a".repeat(64);

describe("only requests through the site reach the backend", () => {
	it("lets everything through when no secret is set (local runs)", () => {
		expect(fromSite(undefined, "203.0.113.9", [])).toBe(true);
	});

	it("accepts the right header, the current secret or the previous one", () => {
		expect(fromSite(SECRET, "203.0.113.9", [SECRET])).toBe(true);
		expect(fromSite(SECRET, "203.0.113.9", ["c".repeat(64), SECRET])).toBe(true);
	});

	it("refuses a missing, wrong or partial header", () => {
		expect(fromSite(undefined, "203.0.113.9", [SECRET])).toBe(false);
		expect(fromSite("b".repeat(64), "203.0.113.9", [SECRET])).toBe(false);
		expect(fromSite(SECRET.slice(0, 10), "203.0.113.9", [SECRET])).toBe(false);
		expect(fromSite(`${SECRET}x`, "203.0.113.9", [SECRET])).toBe(false);
	});

	it("lets the container's own health check through", () => {
		expect(fromSite(undefined, "127.0.0.1", [SECRET])).toBe(true);
		expect(fromSite(undefined, "::1", [SECRET])).toBe(true);
		expect(fromSite(undefined, "::ffff:127.0.0.1", [SECRET])).toBe(true);
		expect(fromSite(undefined, undefined, [SECRET])).toBe(false);
	});
});

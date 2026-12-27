// The built app in a real browser: pages render under the strict CSP with no errors, the
// device lock seals this browser, and two people talk through a direct-chat link over the
// relay. Nothing here needs testnet. Passphrases are random throwaways made per run.
import { randomBytes } from "node:crypto";
import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * Console errors, uncaught exceptions and failed responses on a page (a CSP violation shows
 * as a console error). One exception: the relay answers 404 for a mailbox nobody wrote to
 * yet (an empty chat room), by design, and the browser logs that as an error.
 */
function watch(page: Page): string[] {
	const errors: string[] = [];
	const emptyMailbox = (url: string, status: number) => status === 404 && new URL(url).pathname.startsWith("/v1/");
	page.on("console", (m) => {
		if (m.type() !== "error") return;
		const url = m.location().url;
		if (/status of 404/.test(m.text()) && url && emptyMailbox(url, 404)) return;
		errors.push(m.text());
	});
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("response", (r) => {
		if (r.status() >= 400 && !emptyMailbox(r.url(), r.status())) errors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`);
	});
	return errors;
}

async function lockDevice(page: Page) {
	const pass = randomBytes(12).toString("hex");
	await page.locator("#lock-passphrase").fill(pass);
	await page.locator("#lock-passphrase-again").fill(pass);
	await page.locator("#lock-passphrase-submit").click();
	await expect(page.locator("#set-up-lock")).toHaveCount(0, { timeout: 30_000 });
}

async function person(browser: Browser) {
	const ctx = await browser.newContext();
	const page = await ctx.newPage();
	return { ctx, page, errors: watch(page) };
}

test("the landing page, help and the lost-link pages render with no errors", async ({ page }) => {
	const errors = watch(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toContainText("One wallet. Your team decides.");
	// A first visit: the two ways to start lead, and no wallet list (there is none yet).
	await expect(page.locator("#play-alone")).toHaveText("Try it alone, 2 min");
	await expect(page.getByRole("navigation", { name: "Your wallets" })).toHaveCount(0);
	// Making a wallet shows where you are in it: the lock first.
	await page.goto("/#new");
	await expect(page.getByRole("list", { name: "Steps to a team wallet" }).locator('[aria-current="step"]')).toHaveText("Lock this device");
	await page.goto("/#privacy");
	// The skip link moves focus to the page and keeps the address (the hash is the route).
	await page.getByRole("button", { name: "Skip to the page" }).focus();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/#privacy$/);
	await expect(page.locator("#main")).toBeFocused();
	// The old help address opens the docs' questions.
	await page.goto("/#help");
	await expect(page.getByRole("heading", { level: 1, name: "Questions" })).toBeVisible();
	await page.getByText("XLM or USDC?").click();
	await expect(page.getByText("A wallet holds one asset")).toBeVisible();
	// A cut-off link and a wallet kept on another device each get their own page, not the landing page.
	await page.goto("/#somethingodd");
	await expect(page.getByRole("heading", { name: "This link does not work" })).toBeVisible();
	await page.goto(`/#w=${"0".repeat(32)}`);
	await expect(page.getByRole("heading", { name: "Not on this device" })).toBeVisible();
	expect(errors).toEqual([]);
});

test("the docs: search opens an article, and its sections are listed", async ({ page }) => {
	const errors = watch(page);
	await page.goto("/#docs");
	await expect(page.getByRole("heading", { level: 1, name: "What would you like to know?" })).toBeVisible();
	await page.getByRole("button", { name: "How it's built" }).click();
	await expect(page.getByRole("link", { name: /How it works inside/ })).toBeVisible();
	await page.getByLabel("Search the docs").fill("lost device");
	await expect(page.getByRole("link", { name: /Keeping your share safe/ })).toBeVisible();
	await page.getByLabel("Search the docs").press("Enter");
	await expect(page).toHaveURL(/#docs\/security$/);
	await expect(page.getByRole("heading", { level: 1, name: "Keeping your share safe" })).toBeVisible();
	await page.getByRole("complementary", { name: "On this page" }).getByRole("button", { name: "A lost device" }).click();
	await expect(page.getByRole("heading", { level: 2, name: "A lost device" })).toBeInViewport();
	await expect(page).toHaveURL(/#docs\/security$/);
	await page.goto("/#docs/no-such-article");
	await expect(page.getByRole("heading", { name: "No article by that name" })).toBeVisible();
	expect(errors).toEqual([]);
});

test("a mistyped page address gets the app's not-found page", async ({ page }) => {
	const res = await page.goto("/no/such/page");
	expect(res?.status()).toBe(404);
	await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});

test("two people talk through a direct-chat link", async ({ browser }) => {
	const ada = await person(browser);
	await ada.page.goto("/#chats");
	await lockDevice(ada.page);
	await ada.page.locator("#start-chat-name").fill("Ada");
	await ada.page.getByRole("button", { name: "Make the link" }).click();
	const link = (await ada.page.locator("#chat-link").textContent({ timeout: 30_000 }))!.trim();
	expect(link).toMatch(/#chat=[0-9a-f]{32}\./);

	const bo = await person(browser);
	await bo.page.goto(link.slice(link.indexOf("#")).replace(/^/, "/"));
	await lockDevice(bo.page);
	await bo.page.locator("#join-chat-name").fill("Bo");
	await bo.page.getByRole("button", { name: "Join the chat" }).click();
	await expect(bo.page.getByRole("heading", { name: "With Ada" })).toBeVisible({ timeout: 30_000 });

	await expect(ada.page.getByRole("heading", { name: "With Bo" })).toBeVisible({ timeout: 30_000 });
	await ada.page.locator("#chat-text").fill("Hello from Ada");
	await ada.page.getByRole("button", { name: "Send" }).click();
	await expect(bo.page.locator(".messages")).toContainText("Hello from Ada", { timeout: 30_000 });

	expect(ada.errors).toEqual([]);
	expect(bo.errors).toEqual([]);
	await ada.ctx.close();
	await bo.ctx.close();
});

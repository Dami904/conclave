# UI audit, 2026-12-27

## Redesign: bold blocks (after the audit below)

After the audit, the look itself changed. The candle-lit landing page and the paintings were judged hard to read,
the hero especially, so the app moved to one of three directions mocked up side by side: a bento of bold colour
blocks. The logo is new too: a C around a keyhole (a wallet that opens only together).

| What | Before | After |
|---|---|---|
| Type | Italiana, IM Fell English, Inter Tight | Sora (400 to 800) for everything, JetBrains Mono for addresses |
| Colour | Teal-black nave, vellum, vermilion wax | A white ground; violet means action, lime the rule, coral privacy, ink the key |
| Landing hero | A painting, gothic arches and candles behind a three-line serif title | One violet block: "One wallet. Your team decides.", one sentence, two buttons, your wallets if you have any. Beside it, the rule shown as two approvals out of three |
| Below the hero | A codex of three folios, then three "doors" | Three small blocks (no one holds the key, hidden on chain, just a browser), what it is built on, then the sections a product landing page carries: how it works, features, what outsiders see, who it is for, a comparison with a shared login and an on-chain multisig, security with its honest limits, questions, a last call to start, and a footer with link columns |
| Pictures | 11 public-domain paintings | None. The logo, member seals and wallet badges are SVG. A test fails if an image file appears in `web/public/` beyond the icon |
| Sent payment | Chimney, white smoke, "Habemus solutionem." | A green "Payment sent" banner with a tick |
| Dark mode | Teal | None: the page stays light, on white |

Checked rendered at 1440, 1280, 1024, 768 and 390 px, with no sideways scroll at any width and no page
errors; unit tests, lint, typecheck, guardrails, build and the browser tests all pass.

![The whole landing page](ui-audit/redesign-landing-light.jpg)

![A demo wallet's overview](ui-audit/redesign-wallet-overview.jpg)

![The docs home](ui-audit/redesign-docs-home.jpg)

<img src="ui-audit/redesign-landing-phone.jpg" alt="Landing page on a phone, 390 px wide" width="260">

The rest of this report is the audit that came first. Its before and after pictures show the earlier look.

## The audit

This audit followed the unslop-ui rules: remove what people can do without, put the main task first, keep the
features and the look of the time. Every page was captured at 1440 and 390 px, with no wallet and with a demo
wallet, before and after the changes. The landing, overview, members and docs pages were also captured at 1280,
1024 and 768 px. Every screen named here was looked at rendered, not only read in code.

## 1. Audit by page

| Page | What was wrong | Priority |
|---|---|---|
| Landing, returning visitor | Your wallets sat at the very bottom of a long page ("On this device"), under the full introduction. A returning person had to scroll past everything to reach their own money. | High |
| Landing | A four-step "First steps" tour box below the fold repeated the three ways to start just above it. It was unlikely to be seen. | Medium |
| Landing | Jargon and slogans: "t of n", "The doors are sealed while your team decides", an invite card that explained `#join=`, and the slogan repeated in the footer. | Low |
| Security & recovery | With no lock set, **the lock form appeared twice** on one page (and two elements shared one id). Its hint sent people to "(Security page)" while they were on it. | High |
| Members & device | It said money moves to a new wallet "with one approved private payment". It moves in batches of up to five. | High (wrong) |
| Wallet overview | The balance, the thing a wallet is for, came after the demo notice and the guide. A payment waiting for approval came after them too. "In session / The doors are open" meant "nothing is waiting for approval". | Medium |
| Wallet overview (demo) | An empty "Recent" box with a painting said what the guide above it already said. | Low |
| Create a team wallet | It opened straight on a lock form, with no sign that naming the wallet and inviting the team came next. | Medium |
| Waiting for you | An empty list still carried a sentence about checking listed payments. | Low |
| Every wallet and app page (not the docs or the not-found page) | A decorative label above each title ("The ledger", "Be paid privately", "Among the members"). | Low |
| Demo wallets | A demo could never be removed. Each "Try it alone" added another (Demo wallet 2, 3…) to every list. | Medium (missing) |

## 2. Issues by priority, and what changed

**High**
- **Returning visitors.** When this device keeps a wallet, the hero now shows **Your wallets** right under the
  opening line: one row per wallet, each opening it. A locked device shows "N wallets, locked", which goes to
  unlocking. Try it alone and New team wallet become secondary. The old list at the bottom is gone. Checked with the
  keyboard: Tab reaches the wallet before Try it alone. Clicking it opens the wallet.
- **Duplicate lock form.** The second form became a one-line Backup files card that points to the lock at the top
  of the page. The hint now reads "…enough teammates can repair it on a new device".
- **Wrong batch text.** Members now says "approved private payments". Real wallets add that the steps are below;
  demos don't, since they have no such steps.

**Medium**
- **Overview order:** the balance and the rule come first, then any payment waiting for approval, then the guide,
  then Recent. "In session" became **Waiting for approval** ("None · Nothing is waiting").
- **Create a team wallet** shows a three-step stepper: Lock this device, Name and rule, Invite your team. It reuses
  the setup page's stepper, which is now the shared `Stepper` component.
- **Remove a demo wallet:** Members & device → **Remove this demo wallet**. One confirming step appears in place,
  not as a pop-up: "Its test money stays in the pool… cannot be undone", with **Yes, remove it** and **Keep it**.
  Real wallets are refused in code (`forgetDemoWallet`), because their share exists only on that device.
- The landing tour was removed.

**Low**
- Decorative labels above titles were removed on every wallet and app page. The docs and the not-found page keep
  theirs, as part of their editorial layout.
- Plainer words: "Your rule" for "t of n"; a new opening line; "Three ways to start"; the invite card now says what
  happens (a short code, your share is made there).
- The empty-list sentence on Waiting for you is hidden when nothing is waiting.
- The empty Recent box is hidden in a demo with no activity.

## 3. Elements removed

- The first-run tour (component, its storage flag and styles).
- The bottom "On this device" lists and their styles.
- The second lock form on Security.
- 25 decorative labels above page titles, with the `eyebrow` prop of `PageHead`.
- The slogan in the landing footer.
- The empty Recent box in an untouched demo.
- The text on Waiting for you when it is empty.

## 4. Wording, before and after

| Where | Before | After |
|---|---|---|
| Landing opening line | The doors are sealed while your team decides. Money moves only when… | Money moves only when enough members approve, each from their own device. No one ever holds the whole key… |
| Landing strip | t of n · members must approve every payment | Your rule · you choose how many members must approve |
| Landing section | Enter the conclave | Three ways to start |
| Invite card | Open the link you were sent in this browser. It contains #join=; the secret part never reaches our server. | Open the invite link a teammate sent you, in the browser you will use for this wallet. You will check a short code with them, and your share is made there. |
| Overview tile | In session · None · The doors are open: propose a payment. | Waiting for approval · None · Nothing is waiting. |
| Payment card label | The doors are sealed / Concluded | Waiting for approval / Decided |
| Demo notice | Demo only · playing every member… (3 lines) | **Demo wallet.** This browser plays all 3 members, so it could spend alone: fine for trying Conclave on testnet, wrong for real money… |
| Guide heading | Try it in four steps · 0 of 4 done / Follow the path | 0 of 4 done / Try it in four steps |
| Lock hint | …your teammates can repair it for a new device (Security page). | …but enough teammates can repair it on a new device. |
| Lock reason (new wallet) | This device is about to keep your share of the new wallet's key. | Your share of the new wallet's key will live in this browser, so seal it first. It takes a few seconds. |
| Members title | Members & this device | Members & device (matches the menu) |
| Docs section | The rule: any t of n | The rule: how many must approve |

## 5. Components simplified, merged or reused

- `Stepper` (Pages.tsx) is shared by Create a team wallet and the setup page, which had its own copy.
- `PageHead` takes only a title, an optional crest and actions.
- `ForgetDemo` (Wallet.tsx) uses the existing danger and secondary buttons.
- The wallet list reuses `Crest` and `walletLabel`.

## 6. Before and after

These are pre-redesign screenshots, kept for this audit's own before and after. They are not the current look:
for that, see the Redesign section at the top.

Each picture shows the page before (left) and after (right), with the same data. They are a snapshot of 2026-12-27:
the UI will move on, and they should not be re-shot for every change.

| | |
|---|---|
| Landing, returning visitor | ![landing, before and after](ui-audit/landing-returning.jpg) |
| Wallet overview | ![wallet overview, before and after](ui-audit/wallet-overview.jpg) |
| Wallet overview, phone | ![wallet overview on a phone, before and after](ui-audit/wallet-overview-phone.jpg) |
| Security & recovery, no lock yet | ![security, before and after](ui-audit/security.jpg) |
| Create a team wallet | ![create a team wallet, before and after](ui-audit/create-wallet.jpg) |
| Members & device (demo) | ![members, before and after](ui-audit/members-demo.jpg) |

Measures at 1440 px (words in the page body, filled buttons, distinct text sizes):

| Visitor | Page | Words | Filled buttons | Text sizes |
|---|---|---|---|---|
| no wallet | landing | 468 → 440 | 2 → 1 | 19 → 19 |
| with a wallet | landing | 478 → 448 | 2 → 0 | 21 → 19 |
| with a wallet | overview | 267 → 219 | 3 → 3 | 15 → 15 |
| either | security | 339 → 278 | 6 → 4 | 11 → 10 |
| either | waiting for you | 34–40 → 15 | 1 → 1 | 7–10 → 8–9 |
| no wallet | create a team wallet | 91 → 104 (the stepper) | 3 → 3 | 10 → 10 |

No page overflows sideways at any width. The only console errors are expected: the not-found page answers 404,
and the relay answers 404 for a team mailbox nobody has written to yet.

## 7. Screen sizes checked

- 1440 and 390 px: every page, with no wallet and with a demo wallet.
- 1280, 1024 and 768 px: landing, overview, members, docs.
- Light only (there is no dark mode).

## 8. Test results

- Unit: 370 passed in 58 files. New: `test/forget-demo.test.ts`, 5 tests:
  - a demo is removed with its keys, and nothing else;
  - a real wallet is refused;
  - a check still running when the wallet was removed never writes it back (every write-back goes through
    `updateWallet`);
  - a wallet still here is updated;
  - a damaged entry is skipped instead of breaking the wallet list.

  Both guards were removed once to confirm their tests fail.
- Browser: 4 passed. The first test now checks the first-visit landing page and the new-wallet stepper, instead of
  the removed tour.
- An extra browser run against the live build:
  - keyboard order to Your wallets;
  - the wallet link opening the wallet;
  - Keep it, then Yes, remove it;
  - the landing page afterwards (no list, Try it alone primary again);
  - the removed wallet's address showing Not on this device;
  - no page errors.
- Lint, typecheck, guardrails and build pass.

## 9. Code removed

- `Tour`, `tourKey` and `STEPS` from Help.tsx.
- The `.tour` and `.saved` styles.
- The `eyebrow` prop and the titles' label pairs in Wallet.tsx.
- The setup page's inline stepper markup.
- An unused `SetUpLock` import in Security.tsx.

## 10. Decisions left

- **Text sizes.** The landing page still uses 19 text sizes and app pages 9 to 15. Reducing them to a small scale
  touches most of the stylesheet. It is worth doing as its own pass, so it can be checked page by page.
- **Brand metaphors.** I kept "Press your seal", "White smoke" and "Habemus solutionem" (after a payment is sent).
  The redesign later replaced the smoke and the Latin with a plain "Payment sent" banner; approvals still show as
  member seals.
- **Removing a real wallet** from a device is still not offered: its share exists only there. It could be offered
  once a fresh backup file is confirmed.

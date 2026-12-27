# Demo run-of-show (about 5 minutes)

Testnet only. Rehearse once on the machine you will present from, with the server already running and the circuit
files already loaded (open one wallet's payment page beforehand so they are cached).

## Before you start

- Server up: `pnpm build && pnpm build:server`, then start it with the relayer identity (CONTRIBUTING.md). Open
  `/health`: it should show the relayer's balance. Restart the server after every build (its CSP hashes are read at
  start).
- Two browser windows side by side, each with its own profile, both on the app, each with its device lock set.
- A wallet made with "Try it alone" that already holds 20 test XLM (one deposit done), for when time is short.
- `docs/LIMITATIONS.md` open in a tab, in case of a "what doesn't it do?" question.

## Script

| Time | Do | Say |
|---|---|---|
| 0:00 | Landing page | "A team's money where no one person holds the key, and nobody outside can see the amounts, who was paid, or who approved." |
| 0:20 | **Try it alone**: three members are seated in this browser | "Each member's device holds one share of a FROST key. Two of three must sign." |
| 0:50 | New payment: pay 5 XLM to the other window's receive address, note "December rent", open 1 hour | "The note is sealed for the members. It never touches the chain." |
| 1:20 | Approve as two members. **Watch this moment**: the proof is made in the browser | "That is a Groth16 proof that checks the team's group signature inside the circuit. The pool contract only sees a valid proof, not who signed." |
| 2:00 | Open the transaction on the explorer | "No amount, no recipient, no approvers: just a proof and a commitment." |
| 2:30 | Other window: the received payment appears in its balance | "Only the receiving wallet can open the note." |
| 3:00 | Messages tab, then a payment's thread | "Team chat, sealed the same way. The relay sees bytes and timing only." |
| 3:30 | Members & device: the repair link, then Security & recovery | "Lose a phone, and teammates rebuild your share by comparing a 12-digit code. No seed phrase, no server that can do it alone." |
| 4:15 | New payment → "Several payments at once" (show the form, do not run it) | "Approve a list once; each step is still checked and signed as its own payment." |
| 4:40 | Help → the build fingerprint | "And you can check that the site serves the code in the repo." Close: "Shared money, private decisions." |

## If something goes wrong

- **The proof takes long, or the Wi-Fi is slow.** Keep talking through the explorer view of an earlier payment (keep
  its link in a tab). Say: "The browser is proving a circuit of about 17,000 constraints." Time it during the rehearsal
  so you know how long to talk.
- **The app shows "Loading…" forever.** The server was not restarted after a build. Restart it (stop it by its
  process id), reload.
- **"Not sent: …" from the relayer.** Check `/health`. If the relayer is out of test XLM, say so, show the earlier
  payment instead, and top it up afterwards.
- **No network at all.** Switch to screenshots of the same flow taken during the rehearsal, and run `pnpm e2e` locally to show the
  two-person chat working against the in-memory relay.
- **A terminal command misbehaves.** Don't debug live. Move to the next row of the script.

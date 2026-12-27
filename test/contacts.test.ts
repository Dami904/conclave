// The address book: names this device gives to addresses. Never sent anywhere.
import { Keypair } from "@stellar/stellar-sdk";
import { receiveAddress } from "./support";
import { describe, expect, it } from "vitest";
import { addContact, checkContact, nameFor, parseContacts, removeContact } from "../src/core/contacts";

const RECEIVE = receiveAddress(2);
const ACCOUNT = Keypair.random().publicKey();
// Same shape, last character changed: the checksum no longer matches.
const BAD = `${ACCOUNT.slice(0, -1)}${ACCOUNT.endsWith("A") ? "B" : "A"}`;

describe("address book", () => {
	it("works out the kind from the address", () => {
		expect(checkContact("Rent fund", `  ${RECEIVE} `)).toEqual({ name: "Rent fund", address: RECEIVE, kind: "pay" });
		expect(checkContact("Exchange", ACCOUNT)).toEqual({ name: "Exchange", address: ACCOUNT, kind: "withdraw" });
	});

	it.each([
		["an empty name", "  ", RECEIVE, /name/],
		["a long name", "x".repeat(41), RECEIVE, /name/],
		["a control character", "a\u0007b", RECEIVE, /name/],
		["something that is no address", "Bob", "hello", /address/],
		["an account with a bad checksum", "Bob", BAD, /address/],
	])("refuses %s", (_n, name, address, msg) => {
		expect(() => checkContact(name, address)).toThrow(msg);
	});

	it("refuses a second contact with the same name or address", () => {
		const list = addContact([], checkContact("Rent fund", RECEIVE));
		expect(() => addContact(list, checkContact("rent FUND", ACCOUNT))).toThrow(/already/);
		expect(() => addContact(list, checkContact("Other", RECEIVE))).toThrow(/already/);
		expect(addContact(list, checkContact("Exchange", ACCOUNT))).toHaveLength(2);
	});

	it("names known addresses and removes contacts", () => {
		const list = addContact(addContact([], checkContact("Rent fund", RECEIVE)), checkContact("Exchange", ACCOUNT));
		expect(nameFor(list, RECEIVE)).toBe("Rent fund");
		expect(nameFor(list, "conclave2.00")).toBeUndefined();
		expect(removeContact(list, RECEIVE).map((c) => c.name)).toEqual(["Exchange"]);
	});

	it("reads stored lists defensively, dropping anything invalid", () => {
		const raw = JSON.stringify([{ name: "Rent fund", address: RECEIVE, kind: "withdraw" }, { name: 5 }, null, { name: "Exchange", address: ACCOUNT }]);
		// Kind comes from the address, not from storage; the list is kept in name order.
		expect(parseContacts(raw)).toEqual([
			{ name: "Exchange", address: ACCOUNT, kind: "withdraw" },
			{ name: "Rent fund", address: RECEIVE, kind: "pay" },
		]);
		expect(parseContacts("not json")).toEqual([]);
		expect(parseContacts(null)).toEqual([]);
	});
});

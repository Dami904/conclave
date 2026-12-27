"use client";
// The address book: names for addresses this device pays, kept in this browser only.
import { useEffect, useState } from "react";
import type { Contact } from "../../src/core/contacts";
import { MAX_CONTACT_NAME } from "../../src/core/contacts";
import { deleteContact, loadContacts, onContacts, saveContact } from "../lib/contacts";
import { PageHead } from "./Pages";

export function useContacts(): Contact[] {
	const [list, setList] = useState<Contact[]>([]);
	useEffect(() => {
		const read = () => setList(loadContacts());
		read();
		return onContacts(read);
	}, []);
	return list;
}

const KIND_LABEL: Record<Contact["kind"], string> = { pay: "Pay privately", withdraw: "Cash out" };

export function AddressBook() {
	const list = useContacts();
	const [name, setName] = useState("");
	const [address, setAddress] = useState("");
	const [error, setError] = useState("");
	const [flash, setFlash] = useState("");
	const add = () => {
		try {
			const c = saveContact(name, address);
			setName("");
			setAddress("");
			setError("");
			setFlash(`Saved ${c.name}.`);
		} catch (e) {
			setFlash("");
			setError((e as Error).message);
		}
	};
	return (
		<>
			<PageHead title="Address book" />
			{error ? (
				<p className="notice error" id="contact-error" role="alert">
					{error}
				</p>
			) : null}
			{flash ? (
				<p className="notice ok" role="status">
					{flash}
				</p>
			) : null}
			<div className="grid wide-narrow">
				<div className="card">
					{list.length ? (
						<ul className="list" id="contacts">
							{list.map((c) => (
								<li key={c.address} data-contact={c.name}>
									<div className="grow">
										<b>{c.name}</b> <span className="badge off">{KIND_LABEL[c.kind]}</span>
										<code className="mono">{c.address}</code>
									</div>
									<button type="button" className="secondary" data-delete-contact={c.name} onClick={() => deleteContact(c.address)}>
										Remove
									</button>
								</li>
							))}
						</ul>
					) : (
						<div className="empty">
							<h2>No contacts yet</h2>
							<p>Save the addresses your teams pay often, and pick them by name when you propose a payment.</p>
						</div>
					)}
				</div>
				<div className="card flat">
					<h2>Add a contact</h2>
					<label htmlFor="contact-name">Name</label>
					<input id="contact-name" maxLength={MAX_CONTACT_NAME} placeholder="e.g. Landlord" value={name} onChange={(e) => setName(e.target.value)} />
					<label htmlFor="contact-address">Address</label>
					<input id="contact-address" autoComplete="off" placeholder="conclave2.… or G…" value={address} onChange={(e) => setAddress(e.target.value)} />
					<p className="hint">
						A Conclave receive address is paid privately; a Stellar account (G…) is for cashing out, which is public. Names stay in this
						browser: other members see only the address, and every member's device checks it.
					</p>
					<div className="actions">
						<button type="button" id="save-contact" onClick={add}>
							Save
						</button>
					</div>
				</div>
			</div>
		</>
	);
}

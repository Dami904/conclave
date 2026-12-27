"use client";
// The wallet lives in this browser (its storage, its key share), so the app is
// loaded only in the browser; the static page is just the frame.
import dynamic from "next/dynamic";

export const ClientApp = dynamic(() => import("./App").then((m) => m.App), {
	ssr: false,
	loading: () => <p className="muted">Loading…</p>,
});

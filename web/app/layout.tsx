import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
// Fonts are self-hosted from the build (CSP font-src 'self'); all under the SIL Open Font License.
import "@fontsource/sora/latin-400.css";
import "@fontsource/sora/latin-500.css";
import "@fontsource/sora/latin-600.css";
import "@fontsource/sora/latin-700.css";
import "@fontsource/sora/latin-800.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "./globals.css";

export const metadata: Metadata = {
	title: "Conclave",
	description: "A shared team wallet on Stellar where no one person holds the key, and outsiders cannot see amounts, recipients or who approved.",
	referrer: "no-referrer",
	// Installable from the browser. No service worker on purpose: every visit loads the code from the
	// server, whose build can be checked (Help), rather than a copy a worker kept from an earlier visit.
	manifest: "/manifest.webmanifest",
	icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = { colorScheme: "light", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
	return (
		<html lang="en">
			<body>
				<div id="app">{children}</div>
			</body>
		</html>
	);
}

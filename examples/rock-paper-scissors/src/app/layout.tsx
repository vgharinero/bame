import '@radix-ui/themes/styles.css';
import { Theme } from '@radix-ui/themes';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
	title: 'Rock-Paper-Scissors (Online Server) — @bame/core & @bame/react',
	description:
		'Multi-tab online Rock-Paper-Scissors powered by createBameHandler & createBameClient',
};

export default function RootLayout({ children }: { children: ReactNode }) {
	return (
		<html lang="en">
			<body style={{ margin: 0 }}>
				<Theme appearance="dark" accentColor="indigo" radius="large">
					{children}
				</Theme>
			</body>
		</html>
	);
}

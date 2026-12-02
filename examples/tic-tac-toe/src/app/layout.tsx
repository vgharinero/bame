import '@radix-ui/themes/styles.css';
import { Theme } from '@radix-ui/themes';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
	title: 'Tic-Tac-Toe — Powered by @bame/core & @bame/react',
	description: 'Playable multiplayer Tic-Tac-Toe built with Bame',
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

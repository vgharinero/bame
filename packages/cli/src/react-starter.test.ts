import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { scaffoldProject } from './index.js';

const workspaceRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../..',
);
const pnpmStore = path.join(workspaceRoot, 'node_modules/.pnpm');

const tempDirs: string[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

function linkStarterDependencies(target: string) {
	const nm = path.join(target, 'node_modules');
	const bameScope = path.join(nm, '@bame');
	fs.mkdirSync(bameScope, { recursive: true });
	fs.symlinkSync(
		path.join(workspaceRoot, 'packages/core'),
		path.join(bameScope, 'core'),
	);
	fs.symlinkSync(
		path.join(workspaceRoot, 'packages/clients/react'),
		path.join(bameScope, 'react'),
	);
	fs.symlinkSync(
		path.join(workspaceRoot, 'packages/server/vite'),
		path.join(bameScope, 'server-vite'),
	);

	const entries = fs.readdirSync(pnpmStore);
	const linkFromPnpm = (
		predicate: (entry: string) => boolean,
		relTarget: string,
	) => {
		const match = entries.find(predicate);
		if (!match) throw new Error(`Missing ${relTarget} in ${pnpmStore}`);
		fs.symlinkSync(
			path.join(pnpmStore, match, 'node_modules', relTarget),
			path.join(nm, relTarget),
		);
	};

	fs.symlinkSync(
		path.join(workspaceRoot, 'node_modules/react'),
		path.join(nm, 'react'),
	);
	fs.symlinkSync(
		path.join(workspaceRoot, 'node_modules/react-dom'),
		path.join(nm, 'react-dom'),
	);
	fs.symlinkSync(
		path.join(workspaceRoot, 'node_modules/happy-dom'),
		path.join(nm, 'happy-dom'),
	);
	linkFromPnpm((e) => e.startsWith('vite@8.'), 'vite');
	linkFromPnpm(
		(e) => e.startsWith('vitest@') && e.includes('vite@8.'),
		'vitest',
	);

	return path.join(nm, 'vitest/vitest.mjs');
}

describe('@bame/cli react starter hotseat', () => {
	it('switches seats cleanly so both Alice and Bob can play moves', () => {
		const root = fs.mkdtempSync(
			path.join(os.tmpdir(), 'bame-starter-hotseat-'),
		);
		tempDirs.push(root);
		const target = path.join(root, 'starter-app');
		scaffoldProject(target, 'starter-app', 'react');

		const vitestBin = linkStarterDependencies(target);
		fs.writeFileSync(
			path.join(target, 'src/hotseat.test.tsx'),
			`// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import App from './App';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function flush() {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 25));
	});
}

describe('generated react starter hotseat', () => {
	it('allows playing moves from Alice and then switching to Bob to play', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		const container = document.createElement('div');
		document.body.appendChild(container);
		const root = createRoot(container);
		cleanups.push(async () => {
			await act(async () => root.unmount());
			container.remove();
		});

		await act(async () => root.render(<App />));
		await flush();

		expect(container.textContent).toContain('Sticks remaining: 15');
		expect(container.textContent).toContain('Current Turn: Alice');

		const buttonWithText = (text: string) => {
			const btn = [...container.querySelectorAll('button')].find((el) =>
				el.textContent?.includes(text),
			);
			if (!btn) throw new Error(\`Expected button "\${text}"\`);
			return btn;
		};

		// Alice plays -> turn advances to Bob
		await act(async () => buttonWithText('Take 2').click());
		await flush();
		expect(container.textContent).toContain('Sticks remaining: 13');
		expect(container.textContent).toContain('Current Turn: Bob');

		// Switch seat to Bob and play Bob's move
		const bobSeat = buttonWithText('Bob');
		await act(async () => bobSeat.click());
		await flush();
		expect(bobSeat.getAttribute('aria-pressed')).toBe('true');

		await act(async () => buttonWithText('Take 1').click());
		await flush();
		expect(container.textContent).toContain('Sticks remaining: 12');
		expect(container.textContent).toContain('Current Turn: Alice');
	});
});
`,
			'utf8',
		);

		fs.writeFileSync(
			path.join(target, 'vitest.test.config.mjs'),
			'export default {};\n',
			'utf8',
		);
		const output = execFileSync(
			'node',
			[
				vitestBin,
				'run',
				'--config',
				'vitest.test.config.mjs',
				'src/hotseat.test.tsx',
			],
			{
				cwd: target,
				encoding: 'utf8',
			},
		);
		expect(output).toContain('1 passed');
		expect(output).not.toContain('not wrapped in act');
	}, 15_000);
});

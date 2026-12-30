import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { scaffoldProject } from './index.js';

const tempDirs: string[] = [];
const cliRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'..',
);

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe('@bame/cli scaffoldProject', () => {
	it('generates a complete runnable Vite + React starter with online lobby, handler, and contract test', () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bame-cli-react-'));
		tempDirs.push(root);
		const target = path.join(root, 'starter-react');
		scaffoldProject(target, 'starter-react', 'react');

		const expectedFiles = [
			'package.json',
			'tsconfig.json',
			'index.html',
			'vite.config.ts',
			'src/main.tsx',
			'src/App.tsx',
			'src/game.ts',
			'src/game.test.ts',
			'src/server/handler.ts',
		];
		for (const file of expectedFiles) {
			expect(fs.existsSync(path.join(target, file)), file).toBe(true);
		}

		const pkg = JSON.parse(
			fs.readFileSync(path.join(target, 'package.json'), 'utf8'),
		) as {
			scripts: Record<string, string>;
			devDependencies: Record<string, string>;
		};
		expect(pkg.scripts.dev).toBe('vite');
		expect(pkg.scripts.test).toBe('vitest run');
		expect(pkg.devDependencies['@bame/server-vite']).toBeDefined();

		const tsconfig = JSON.parse(
			fs.readFileSync(path.join(target, 'tsconfig.json'), 'utf8'),
		) as { include: string[] };
		expect(tsconfig.include).toContain('vite.config.ts');

		const viteCfg = fs.readFileSync(
			path.join(target, 'vite.config.ts'),
			'utf8',
		);
		expect(viteCfg).toContain('bameVitePlugin()');
		expect(viteCfg).not.toContain('games:');

		const handlerFile = fs.readFileSync(
			path.join(target, 'src/server/handler.ts'),
			'utf8',
		);
		expect(handlerFile).toContain('export function buildBameHandler');
		expect(handlerFile).toContain('Symbol.for(');

		const testFile = fs.readFileSync(
			path.join(target, 'src/game.test.ts'),
			'utf8',
		);
		expect(testFile).toContain('defineGameContract');

		const appFile = fs.readFileSync(path.join(target, 'src/App.tsx'), 'utf8');
		expect(appFile).toContain("createBameClient({ url: '/api/bame' })");
		expect(appFile).toContain('onUserIdChange={setLocalUser}');
		expect(appFile).toContain('onUserIdChange={setOnlineUser}');
		expect(appFile).toContain('useLobby()');
		expect(appFile).toContain('useMatchResult(');
		expect(appFile).not.toContain('LobbyGate');
	});

	it('executes built CLI through a bin symlink for both react and console templates', () => {
		const distEntry = path.join(cliRoot, 'dist/index.js');
		if (!fs.existsSync(distEntry)) {
			execFileSync('pnpm', ['build'], { cwd: cliRoot, stdio: 'pipe' });
		}
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bame-cli-bin-'));
		tempDirs.push(root);
		const binDir = path.join(root, 'node_modules/.bin');
		fs.mkdirSync(binDir, { recursive: true });
		const binLink = path.join(binDir, 'bame');
		fs.symlinkSync(distEntry, binLink);

		const options = { cwd: root, stdio: 'pipe' } as const;
		// Windows cannot execute the link itself; npm puts a shim there that calls node.
		const runCli = (...args: string[]) =>
			process.platform === 'win32'
				? execFileSync(process.execPath, [binLink, ...args], options)
				: execFileSync(binLink, args, options);

		runCli('init', 'react-app', '-t', 'react');
		expect(
			fs.existsSync(path.join(root, 'react-app/src/server/handler.ts')),
		).toBe(true);
		expect(fs.existsSync(path.join(root, 'react-app/vite.config.ts'))).toBe(
			true,
		);

		runCli('init', 'console-app', '-t', 'console');
		expect(fs.existsSync(path.join(root, 'console-app/src/play.ts'))).toBe(
			true,
		);
		expect(fs.existsSync(path.join(root, 'console-app/src/game.test.ts'))).toBe(
			true,
		);
	});
});

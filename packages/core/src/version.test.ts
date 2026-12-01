import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	buildAppVersionInfo,
	normalizeAppVersion,
	parseAppVersion,
	resolveAppVersion,
} from './version.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bame-version-test-'));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe('normalizeAppVersion / parseAppVersion', () => {
	it('parses semver+commit and dirty strings', () => {
		expect(normalizeAppVersion('0.1.0+cd8f0c0')).toEqual({
			version: '0.1.0',
			commit: 'cd8f0c0',
			dirty: false,
			buildId: '0.1.0+cd8f0c0',
			label: 'v0.1.0 (cd8f0c0)',
		});

		expect(parseAppVersion('0.1.0+cd8f0c0-dirty')).toEqual({
			version: '0.1.0',
			commit: 'cd8f0c0',
			dirty: true,
			buildId: '0.1.0+cd8f0c0-dirty',
			label: 'v0.1.0 (cd8f0c0-dirty)',
		});

		expect(normalizeAppVersion('1.2.3')).toEqual({
			version: '1.2.3',
			dirty: false,
			buildId: '1.2.3',
			label: 'v1.2.3',
		});
	});

	it('normalizes serialized JSON and partial/full AppVersionInfo objects', () => {
		const built = buildAppVersionInfo({
			version: '0.2.0',
			commit: 'abc1234',
			dirty: false,
		});
		expect(normalizeAppVersion(built)).toEqual(built);
		expect(normalizeAppVersion(JSON.stringify(built))).toEqual(built);
		expect(normalizeAppVersion({ buildId: '0.2.0+abc1234' })).toEqual(built);
		expect(normalizeAppVersion('   ')).toBeNull();
		expect(normalizeAppVersion(null)).toBeNull();
	});

	it('handles opaque build strings without losing buildId', () => {
		expect(normalizeAppVersion('build-42')).toEqual({
			version: 'build-42',
			dirty: false,
			buildId: 'build-42',
			label: 'build-42',
		});
	});
});

describe('resolveAppVersion', () => {
	it('reads package.json version and git commit + dirty status', () => {
		const dir = makeTempDir();
		fs.writeFileSync(
			path.join(dir, 'package.json'),
			JSON.stringify({ name: 'test-game', version: '0.3.5' }),
		);
		execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
		execFileSync('git', ['config', 'user.email', 'test@example.com'], {
			cwd: dir,
			stdio: 'ignore',
		});
		execFileSync('git', ['config', 'user.name', 'Test'], {
			cwd: dir,
			stdio: 'ignore',
		});
		execFileSync('git', ['add', 'package.json'], { cwd: dir, stdio: 'ignore' });
		execFileSync('git', ['commit', '-m', 'init'], {
			cwd: dir,
			stdio: 'ignore',
		});
		const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
			cwd: dir,
			encoding: 'utf8',
		}).trim();

		const clean = resolveAppVersion({ cwd: dir, env: {} });
		expect(clean).toEqual({
			version: '0.3.5',
			commit: sha,
			dirty: false,
			buildId: `0.3.5+${sha}`,
			label: `v0.3.5 (${sha})`,
		});

		fs.writeFileSync(path.join(dir, 'untracked.txt'), 'dirty');
		const dirty = resolveAppVersion({ cwd: dir, env: {} });
		expect(dirty).toEqual({
			version: '0.3.5',
			commit: sha,
			dirty: true,
			buildId: `0.3.5+${sha}-dirty`,
			label: `v0.3.5 (${sha}-dirty)`,
		});
	});

	it('falls back to 0.0.0 and CI env vars when package.json and .git are unavailable', () => {
		const dir = makeTempDir();
		expect(resolveAppVersion({ cwd: dir, env: {} })).toEqual({
			version: '0.0.0',
			dirty: false,
			buildId: '0.0.0',
			label: 'v0.0.0',
		});

		expect(
			resolveAppVersion({
				cwd: dir,
				env: { GITHUB_SHA: 'cd8f0c0123456789abcdef' },
			}),
		).toEqual({
			version: '0.0.0',
			commit: 'cd8f0c0',
			dirty: false,
			buildId: '0.0.0+cd8f0c0',
			label: 'v0.0.0 (cd8f0c0)',
		});

		fs.writeFileSync(
			path.join(dir, 'package.json'),
			JSON.stringify({ version: '1.4.0' }),
		);
		expect(
			resolveAppVersion({
				cwd: dir,
				env: { VERCEL_GIT_COMMIT_SHA: '99aabbccddeeff' },
			}),
		).toEqual({
			version: '1.4.0',
			commit: '99aabbc',
			dirty: false,
			buildId: '1.4.0+99aabbc',
			label: 'v1.4.0 (99aabbc)',
		});

		expect(
			resolveAppVersion({
				cwd: dir,
				env: { BAME_APP_VERSION: '1.4.0+f00ba44' },
			}),
		).toEqual({
			version: '1.4.0',
			commit: 'f00ba44',
			dirty: false,
			buildId: '1.4.0+f00ba44',
			label: 'v1.4.0 (f00ba44)',
		});
	});
});

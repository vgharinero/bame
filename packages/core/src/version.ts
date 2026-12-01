import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	type AppVersionInfo,
	type AppVersionInput,
	BAME_APP_VERSION_GLOBAL,
	buildAppVersionInfo,
	normalizeAppVersion,
	parseAppVersion,
} from './services/version.js';

export type { AppVersionInfo, AppVersionInput };
export {
	BAME_APP_VERSION_GLOBAL,
	buildAppVersionInfo,
	normalizeAppVersion,
	parseAppVersion,
};

export interface ResolveAppVersionOptions {
	/** Directory containing `package.json` and `.git` (default: `process.cwd()`). */
	cwd?: string;
	/** Environment map for CI/platform commit fallbacks (default: `process.env`). */
	env?: Record<string, string | undefined>;
}

const COMMIT_ENV_VARS = [
	'BAME_APP_VERSION',
	'APP_VERSION',
	'GITHUB_SHA',
	'VERCEL_GIT_COMMIT_SHA',
	'COMMIT_SHA',
] as const;

function readPackageVersion(cwd: string): string {
	try {
		const raw = fs.readFileSync(path.join(cwd, 'package.json'), 'utf8');
		const parsed = JSON.parse(raw) as { version?: unknown };
		if (typeof parsed.version === 'string' && parsed.version.trim()) {
			return parsed.version.trim();
		}
	} catch {
		// Missing or unreadable package.json falls back to '0.0.0'.
	}
	return '0.0.0';
}

function runGit(cwd: string, args: string[]): string | null {
	try {
		const output = execFileSync('git', args, {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
		});
		return output.trim();
	} catch {
		return null;
	}
}

function shortCommit(value: string): string {
	const trimmed = value.trim();
	return /^[0-9a-f]{12,40}$/i.test(trimmed) ? trimmed.slice(0, 7) : trimmed;
}

/**
 * Resolve build version metadata from `package.json` and `git` (with fallback to
 * CI/platform environment variables when `.git` is unavailable).
 *
 * Suitable for build-time injection in Vite (`bameVitePlugin`), Next.js
 * (`next.config.ts` `env`), or Node.js servers.
 */
export function resolveAppVersion(
	options: ResolveAppVersionOptions = {},
): AppVersionInfo {
	const cwd = options.cwd ?? process.cwd();
	const env = options.env ?? process.env;
	let version = readPackageVersion(cwd);
	let commit = runGit(cwd, ['rev-parse', '--short', 'HEAD']) || undefined;
	let dirty = false;

	if (commit) {
		const status = runGit(cwd, ['status', '--porcelain']);
		dirty = Boolean(status && status.length > 0);
	} else {
		for (const key of COMMIT_ENV_VARS) {
			const raw = env[key]?.trim();
			if (!raw) continue;

			if (key === 'BAME_APP_VERSION' || key === 'APP_VERSION') {
				if (raw.startsWith('{')) {
					const parsed = normalizeAppVersion(raw);
					if (parsed) return parsed;
				}
				if (raw.includes('+')) {
					const parsed = normalizeAppVersion(raw);
					if (parsed) {
						if (version === '0.0.0') version = parsed.version;
						commit = parsed.commit ? shortCommit(parsed.commit) : undefined;
						dirty = Boolean(parsed.dirty);
						break;
					}
				}
			}

			commit = shortCommit(raw);
			break;
		}
	}

	return buildAppVersionInfo({ version, commit, dirty });
}

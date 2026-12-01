export const BAME_APP_VERSION_GLOBAL = '__BAME_APP_VERSION__';

export interface AppVersionInfo {
	/** Semantic version from package.json (fallback `'0.0.0'`). */
	version: string;
	/** Short git commit SHA or CI/platform commit identifier when available. */
	commit?: string;
	/** Whether the working tree had uncommitted changes at build time. */
	dirty?: boolean;
	/** Canonical build identifier used for equality checks (e.g. `'0.1.0+cd8f0c0'`). */
	buildId: string;
	/** Human-readable display label (e.g. `'v0.1.0 (cd8f0c0)'`). */
	label: string;
}

export type AppVersionInput = string | AppVersionInfo;

export interface BuildAppVersionOptions {
	version?: string;
	commit?: string;
	dirty?: boolean;
	buildId?: string;
	label?: string;
}

const SEMVER_PREFIX_RE = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function formatAppVersionLabel(options: {
	version: string;
	commit?: string;
	dirty?: boolean;
}): string {
	const version = options.version.trim() || '0.0.0';
	const commit = options.commit?.trim() || undefined;
	const dirty = Boolean(options.dirty);
	if (commit) {
		return `v${version} (${commit}${dirty ? '-dirty' : ''})`;
	}
	return dirty ? `v${version} (dirty)` : `v${version}`;
}

export function buildAppVersionInfo(
	options: BuildAppVersionOptions = {},
): AppVersionInfo {
	const version = options.version?.trim() || '0.0.0';
	const commit = options.commit?.trim() || undefined;
	const dirty = Boolean(options.dirty);
	const suffix = commit
		? `+${commit}${dirty ? '-dirty' : ''}`
		: dirty
			? '-dirty'
			: '';
	const buildId = options.buildId?.trim() || `${version}${suffix}`;
	const label =
		options.label?.trim() || formatAppVersionLabel({ version, commit, dirty });
	return {
		version,
		...(commit ? { commit } : {}),
		dirty,
		buildId,
		label,
	};
}

function normalizeObject(raw: Record<string, unknown>): AppVersionInfo | null {
	const rawBuildId =
		typeof raw.buildId === 'string' ? raw.buildId.trim() : undefined;
	const rawVersion =
		typeof raw.version === 'string' ? raw.version.trim() : undefined;
	const rawCommit =
		typeof raw.commit === 'string' ? raw.commit.trim() : undefined;
	const rawLabel = typeof raw.label === 'string' ? raw.label.trim() : undefined;
	const hasDirty = typeof raw.dirty === 'boolean';

	if (!rawBuildId && !rawVersion) {
		return null;
	}

	const fromBuildId = rawBuildId ? parseAppVersionString(rawBuildId) : null;
	if (fromBuildId && !rawVersion && !rawCommit && !hasDirty && !rawLabel) {
		return fromBuildId;
	}

	const version = rawVersion || fromBuildId?.version || rawBuildId || '0.0.0';
	const commit = rawCommit || fromBuildId?.commit;
	const dirty = hasDirty
		? (raw.dirty as boolean)
		: (fromBuildId?.dirty ?? false);
	const buildId = rawBuildId || undefined;
	const label =
		rawLabel ||
		(fromBuildId && !rawVersion && !rawCommit && !hasDirty
			? fromBuildId.label
			: undefined);

	return buildAppVersionInfo({
		version,
		commit,
		dirty,
		buildId,
		label,
	});
}

function parseAppVersionString(raw: string): AppVersionInfo | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;

	if (trimmed.startsWith('{')) {
		try {
			const parsed = JSON.parse(trimmed) as unknown;
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				return normalizeObject(parsed as Record<string, unknown>);
			}
			return null;
		} catch {
			return null;
		}
	}

	const plusIndex = trimmed.indexOf('+');
	if (plusIndex > 0) {
		const left = trimmed.slice(0, plusIndex);
		const meta = trimmed.slice(plusIndex + 1);
		if (SEMVER_PREFIX_RE.test(left) && meta.length > 0) {
			const version = left.replace(/^v(?=\d)/, '');
			const dirty = meta.endsWith('-dirty');
			const commit =
				(dirty ? meta.slice(0, -'-dirty'.length) : meta) || undefined;
			return buildAppVersionInfo({
				version,
				commit,
				dirty,
				buildId: `${version}+${meta}`,
			});
		}
	}

	if (SEMVER_PREFIX_RE.test(trimmed)) {
		const withoutV = trimmed.replace(/^v(?=\d)/, '');
		if (withoutV.endsWith('-dirty')) {
			const base = withoutV.slice(0, -'-dirty'.length);
			if (SEMVER_PREFIX_RE.test(base)) {
				return buildAppVersionInfo({
					version: base,
					dirty: true,
				});
			}
		}
		return buildAppVersionInfo({
			version: withoutV,
			dirty: false,
		});
	}

	return {
		version: trimmed,
		dirty: false,
		buildId: trimmed,
		label: trimmed,
	};
}

/**
 * Parse and normalize an `AppVersionInfo` object or plain version string
 * (such as `'0.1.0+cd8f0c0'` or serialized JSON). Returns `null` when empty or invalid.
 */
export function normalizeAppVersion(
	input: AppVersionInput | null | undefined,
): AppVersionInfo | null;
export function normalizeAppVersion(input: unknown): AppVersionInfo | null;
export function normalizeAppVersion(input: unknown): AppVersionInfo | null {
	if (input === null || input === undefined) return null;
	if (typeof input === 'string') return parseAppVersionString(input);
	if (typeof input === 'object' && !Array.isArray(input)) {
		return normalizeObject(input as Record<string, unknown>);
	}
	return null;
}

export const parseAppVersion = normalizeAppVersion;

export function readGlobalAppVersion(): AppVersionInfo | null {
	const raw = (globalThis as { __BAME_APP_VERSION__?: unknown })
		.__BAME_APP_VERSION__;
	return normalizeAppVersion(raw);
}

function readEnvValue(getter: () => string | undefined): string | undefined {
	try {
		return getter();
	} catch {
		return undefined;
	}
}

export function resolveServerAppVersion(
	explicit?: AppVersionInput,
): AppVersionInfo | null {
	if (explicit !== undefined) return normalizeAppVersion(explicit);
	const envVersion = readEnvValue(() => process.env.BAME_APP_VERSION);
	if (envVersion) {
		const parsed = normalizeAppVersion(envVersion);
		if (parsed) return parsed;
	}
	return readGlobalAppVersion();
}

export function resolveClientAppVersion(
	explicit?: AppVersionInput,
): AppVersionInfo | null {
	if (explicit !== undefined) return normalizeAppVersion(explicit);
	const globalVersion = readGlobalAppVersion();
	if (globalVersion) return globalVersion;
	const nextPublic = readEnvValue(() => process.env.NEXT_PUBLIC_BAME_VERSION);
	if (nextPublic) {
		const parsed = normalizeAppVersion(nextPublic);
		if (parsed) return parsed;
	}
	return null;
}

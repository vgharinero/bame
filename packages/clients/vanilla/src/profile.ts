import type {
	BameRuntime,
	ErrorDetails,
	Profile,
	ProfileGameStats,
	Unsubscribe,
	UpdateProfileInput,
} from '@bame/core';
import {
	createListenerSet,
	type ReadableStore,
	toErrorFailure,
} from './internal.js';

export interface ProfileStoreSnapshot {
	profile: Profile | null;
	stats: ProfileGameStats | null;
	statsByGame: Record<string, ProfileGameStats> | null;
	loading: boolean;
	error: string | null;
	errorDetails: ErrorDetails | null;
}

export interface ProfileStore extends ReadableStore<ProfileStoreSnapshot> {
	updateProfile(updates: UpdateProfileInput): Promise<Profile | null>;
	setUserId(userId?: string, gameName?: string): void;
}

/**
 * Reactive store loading and subscribing to a player's profile and stats.
 */
export function createProfileStore(
	bame: BameRuntime,
	initialUserId?: string,
	initialGameName?: string,
): ProfileStore {
	let userId = initialUserId;
	let gameName = initialGameName;
	let profile: Profile | null = null;
	let loading = Boolean(userId);
	let error: string | null = null;
	let errorDetails: ErrorDetails | null = null;
	let disposed = false;
	let gen = 0;
	let unsub: Unsubscribe | null = null;

	const getSnapshot = (): ProfileStoreSnapshot => {
		const stats = profile
			? gameName
				? (profile.statsByGame?.[gameName] ?? {
						wins: 0,
						losses: 0,
						draws: 0,
						totalGames: 0,
						totalScore: 0,
					})
				: { ...profile.stats, totalScore: 0 }
			: null;
		return {
			profile,
			stats,
			statsByGame: profile?.statsByGame ?? null,
			loading,
			error,
			errorDetails,
		};
	};

	const emitter = createListenerSet(getSnapshot);

	const bind = () => {
		unsub?.();
		unsub = null;
		gen += 1;
		const myGen = gen;
		error = null;
		errorDetails = null;
		profile = null;

		if (disposed || !userId) {
			loading = false;
			emitter.emit();
			return;
		}

		const targetId = userId;
		loading = true;
		emitter.emit();

		void bame.profiles
			.ensure(targetId)
			.then((ensured) => {
				if (disposed || myGen !== gen) return;
				profile = ensured;
				loading = false;
				emitter.emit();
			})
			.catch((err) => {
				if (disposed || myGen !== gen) return;
				const failure = toErrorFailure(err, 'Failed to load profile');
				error = failure.error;
				errorDetails = failure.errorDetails;
				loading = false;
				emitter.emit();
			});

		unsub = bame.profiles.subscribe(targetId, (updated) => {
			if (disposed || myGen !== gen) return;
			profile = updated;
			emitter.emit();
		});
	};

	bind();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		async updateProfile(updates: UpdateProfileInput) {
			if (!userId) return null;
			error = null;
			errorDetails = null;
			try {
				const updated = await bame.profiles.update(userId, updates);
				profile = updated;
				emitter.emit();
				return updated;
			} catch (err) {
				const failure = toErrorFailure(err, 'Failed to update profile');
				error = failure.error;
				errorDetails = failure.errorDetails;
				emitter.emit();
				throw err;
			}
		},
		setUserId(nextUserId?: string, nextGameName?: string) {
			if (nextUserId === userId && nextGameName === gameName) return;
			const userChanged = nextUserId !== userId;
			userId = nextUserId;
			gameName = nextGameName;
			if (userChanged) bind();
			else emitter.emit();
		},
		destroy() {
			disposed = true;
			unsub?.();
			emitter.clear();
		},
	};
}

export interface LeaderboardSnapshot {
	profiles: Profile[];
	loading: boolean;
	error: string | null;
	errorDetails: ErrorDetails | null;
}

export interface LeaderboardStore extends ReadableStore<LeaderboardSnapshot> {
	refresh(): Promise<Profile[]>;
}

/**
 * Reactive store fetching the leaderboard profile list.
 */
export function createLeaderboardStore(bame: BameRuntime): LeaderboardStore {
	let profiles: Profile[] = [];
	let loading = true;
	let error: string | null = null;
	let errorDetails: ErrorDetails | null = null;
	let disposed = false;

	const getSnapshot = (): LeaderboardSnapshot => ({
		profiles,
		loading,
		error,
		errorDetails,
	});
	const emitter = createListenerSet(getSnapshot);

	const refresh = async (): Promise<Profile[]> => {
		loading = true;
		error = null;
		errorDetails = null;
		emitter.emit();
		try {
			const list = await bame.profiles.list();
			if (!disposed) {
				profiles = list;
			}
			return list;
		} catch (err) {
			if (!disposed) {
				const failure = toErrorFailure(err, 'Failed to load leaderboard');
				error = failure.error;
				errorDetails = failure.errorDetails;
			}
			return [];
		} finally {
			if (!disposed) {
				loading = false;
				emitter.emit();
			}
		}
	};

	void refresh();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		refresh,
		destroy() {
			disposed = true;
			emitter.clear();
		},
	};
}

export interface ProfilesStoreOptions {
	/** Polling interval in ms; default 5000. Set false to refresh only when `userIds` changes. */
	pollIntervalMs?: number | false;
	/** Optional runtime override. */
	runtime?: Pick<BameRuntime, 'profiles'>;
}

function mergeProfileMap(
	members: Set<string>,
	current: Record<string, Profile>,
	incoming: Record<string, Profile>,
): Record<string, Profile> {
	const next: Record<string, Profile> = {};
	for (const [id, profile] of Object.entries(current)) {
		if (members.has(id)) next[id] = profile;
	}
	for (const [id, profile] of Object.entries(incoming)) {
		if (
			members.has(id) &&
			(!Object.hasOwn(next, id) || profile.version > next[id].version)
		) {
			next[id] = profile;
		}
	}
	return next;
}

export interface ProfilesStore extends ReadableStore<Record<string, Profile>> {
	update(userIds: readonly string[], options?: ProfilesStoreOptions): void;
}

/**
 * Fetch and periodically refresh player profiles without opening one SSE stream
 * per player, keeping monotonic versions and cached values on transient failures.
 */
export function createProfilesStore(
	bame: BameRuntime,
	initialUserIds: readonly string[],
	initialOptions: ProfilesStoreOptions = {},
): ProfilesStore {
	let userIds = [...initialUserIds];
	let options = { ...initialOptions };
	let profiles: Record<string, Profile> = {};
	let cache: Record<string, Profile> = {};
	let disposed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let cleanupRun: (() => void) | undefined;

	const getSnapshot = (): Record<string, Profile> => profiles;
	const emitter = createListenerSet(getSnapshot);

	const bind = () => {
		cleanupRun?.();
		cleanupRun = undefined;
		clearTimeout(timer);

		const pollIntervalMs = options.pollIntervalMs ?? 5000;
		const profilesApi = (options.runtime ?? bame).profiles;
		const members = new Set(userIds);
		let runDisposed = false;

		const apply = (incoming: Record<string, Profile>) => {
			if (disposed || runDisposed) return;
			const merged = mergeProfileMap(members, cache, incoming);
			if (JSON.stringify(merged) === JSON.stringify(cache)) return;
			cache = merged;
			profiles = merged;
			emitter.emit();
		};

		const poll = async () => {
			const entries = await Promise.all(
				[...members].map(async (id) => {
					try {
						const profile = await profilesApi.get(id);
						if (profile) return [id, profile] as const;
					} catch {
						// Profile metadata is optional; retain cached values on transient failures.
					}
					return Object.hasOwn(cache, id)
						? ([id, cache[id]] as const)
						: undefined;
				}),
			);
			const incoming: Record<string, Profile> = {};
			for (const entry of entries) {
				if (entry) incoming[entry[0]] = entry[1];
			}
			apply(incoming);
			if (
				!disposed &&
				!runDisposed &&
				pollIntervalMs !== false &&
				Number.isFinite(pollIntervalMs) &&
				pollIntervalMs > 0
			) {
				timer = setTimeout(() => void poll(), pollIntervalMs);
			}
		};

		apply({});
		if (members.size > 0) void poll();

		cleanupRun = () => {
			runDisposed = true;
			clearTimeout(timer);
		};
	};

	bind();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		update(nextIds: readonly string[], nextOptions: ProfilesStoreOptions = {}) {
			const prevKey = userIds.join('\0');
			const nextKey = nextIds.join('\0');
			const prevInterval = options.pollIntervalMs ?? 5000;
			const nextInterval = nextOptions.pollIntervalMs ?? 5000;
			const prevRuntime = options.runtime ?? bame;
			const nextRuntime = nextOptions.runtime ?? bame;

			userIds = [...nextIds];
			options = { ...nextOptions };

			if (
				prevKey !== nextKey ||
				prevInterval !== nextInterval ||
				prevRuntime !== nextRuntime
			) {
				bind();
			}
		},
		destroy() {
			disposed = true;
			cleanupRun?.();
			emitter.clear();
		},
	};
}

import type { GameResult, Match } from '../engine/index.js';
import { playerOutcome } from '../engine/result.js';
import { controllerOf, seatOf } from '../engine/seats.js';
import {
	type Realtime,
	type Storage,
	type StorageOperation,
	type SubscriptionOptions,
	type Unsubscribe,
	VersionConflictError,
} from '../store/index.js';
import { compareStrings } from '../store/json.js';
import { retryOnConflict } from './conflicts.js';
import { assertLimit, bestEffort, type ErrorReporter } from './errors.js';
import { findMatches } from './find-matches.js';

export interface ProfileStats {
	wins: number;
	losses: number;
	draws: number;
	totalGames: number;
}

export interface ProfileGameStats extends ProfileStats {
	totalScore: number;
}

export interface Profile {
	id: string;
	version: number;
	displayName: string;
	avatarUrl: string | null;
	stats: ProfileStats;
	/** Per-game breakdown of wins, losses, draws, totalGames, and cumulative score */
	statsByGame?: Record<string, ProfileGameStats>;
	/** Optional custom player metadata (e.g. Elo rating, rank, badges) */
	metadata?: Record<string, unknown>;
	createdAt: number;
	updatedAt: number;
}

export interface UpdateProfileInput {
	displayName?: string;
	avatarUrl?: string | null;
	metadata?: Record<string, unknown>;
}

export interface ListProfilesFilter {
	/**
	 * Return at most this many, the best first. Default: all of them, or 100
	 * (also the most you can ask for) through `createBameClient`.
	 */
	limit?: number;
	/**
	 * Return the profiles that follow this one: pass the last profile of the
	 * previous page. A page shorter than `limit` is the last one.
	 */
	after?: { id: string; stats: Pick<ProfileStats, 'wins' | 'totalGames'> };
}

/** Leaderboard order: most wins, then most games, then by ID so pages are stable. */
const byRank = (
	a: NonNullable<ListProfilesFilter['after']>,
	b: NonNullable<ListProfilesFilter['after']>,
): number =>
	b.stats.wins - a.stats.wins ||
	b.stats.totalGames - a.stats.totalGames ||
	compareStrings(a.id, b.id);

export const profileChannel = (userId: string) =>
	`profile:${encodeURIComponent(userId)}`;

const emptyStats = (): ProfileStats => ({
	wins: 0,
	losses: 0,
	draws: 0,
	totalGames: 0,
});
const newProfile = (id: string, defaults?: UpdateProfileInput): Profile => ({
	id,
	version: 1,
	displayName: defaults?.displayName ?? id,
	avatarUrl: defaults?.avatarUrl ?? null,
	metadata: defaults?.metadata,
	stats: emptyStats(),
	createdAt: Date.now(),
	updatedAt: Date.now(),
});
function addResult(
	profile: Profile,
	result: GameResult,
	game: string,
	playerId: string,
): Profile {
	const outcome = playerOutcome(result, playerId);
	const add = (stats: ProfileStats): ProfileStats => ({
		wins: stats.wins + Number(outcome === 'win'),
		losses: stats.losses + Number(outcome === 'loss'),
		draws: stats.draws + Number(outcome === 'draw'),
		totalGames: stats.totalGames + 1,
	});
	const previous = profile.statsByGame?.[game] ?? {
		...emptyStats(),
		totalScore: 0,
	};
	return {
		...profile,
		stats: add(profile.stats),
		statsByGame: {
			...profile.statsByGame,
			[game]: {
				...add(previous),
				totalScore: previous.totalScore + (result.scores?.[playerId] ?? 0),
			},
		},
	};
}

/**
 * Prepare result writes, for whoever controls each seat now. The caller commits these with
 * the terminal match.
 */
export async function prepareResultWrites(
	storage: Storage,
	match: Match,
): Promise<{ operations: StorageOperation[]; profiles: Profile[] }> {
	const operations: StorageOperation[] = [],
		profiles: Profile[] = [];
	if (!match.result) return { operations, profiles };
	for (const player of match.players) {
		const userId = controllerOf(match, player.id);
		const existing = await storage.get<Profile>('profiles', userId);
		const updated = addResult(
			existing ?? newProfile(userId),
			match.result,
			match.game,
			player.id,
		);
		updated.version = existing ? existing.version + 1 : 1;
		updated.updatedAt = Date.now();
		operations.push(
			existing
				? {
						type: 'update',
						collection: 'profiles',
						doc: updated,
						expectedVersion: existing.version,
					}
				: { type: 'create', collection: 'profiles', doc: updated },
		);
		profiles.push(updated);
	}
	return { operations, profiles };
}

export const createProfilesService = (
	storage: Storage,
	realtime: Realtime,
	onError?: ErrorReporter,
) => {
	const publish = (profile: Profile) =>
		bestEffort(
			() => realtime.publish(profileChannel(profile.id), profile),
			{ operation: 'profile.publish' },
			onError,
		);
	const ensure = async (
		id: string,
		defaults?: UpdateProfileInput,
	): Promise<Profile> => {
		const existing = await storage.get<Profile>('profiles', id);
		if (existing) return existing;
		const profile = newProfile(id, defaults);
		try {
			await storage.create('profiles', profile);
		} catch (error) {
			if (!(error instanceof VersionConflictError)) throw error;
			const concurrent = await storage.get<Profile>('profiles', id);
			if (concurrent) return concurrent;
			throw error;
		}
		await publish(profile);
		return profile;
	};
	const rebuildStats = async (userId?: string): Promise<Profile[]> => {
		const ids = userId
			? [userId]
			: [
					...new Set([
						...(await storage.find<Profile>('profiles')).map((p) => p.id),
						...(
							await storage.find<Match>('matches', { status: 'finished' })
						).flatMap((m) => m.players.map((p) => controllerOf(m, p.id))),
					]),
				];
		const rebuilt: Profile[] = [];
		for (const id of ids)
			rebuilt.push(
				await retryOnConflict(async () => {
					const current = await ensure(id);
					let next: Profile = {
						...current,
						stats: emptyStats(),
						statsByGame: {},
						version: current.version + 1,
						updatedAt: Date.now(),
					};
					// Re-read on every attempt so a retry never writes stale stats.
					for (const match of await findMatches(storage, {
						userId: id,
						status: 'finished',
					})) {
						const seat = seatOf(match, id);
						if (match.result && seat)
							next = addResult(next, match.result, match.game, seat.id);
					}
					await storage.update('profiles', next, current.version);
					await publish(next);
					return next;
				}, 'Concurrent profile updates'),
			);
		return rebuilt;
	};
	return {
		ensure,
		rebuildStats,
		// Idempotent repair based on persisted results; callers cannot invent a result.
		async recordMatchResult(matchId: string) {
			const match = await storage.get<Match>('matches', matchId);
			if (!match || match.status !== 'finished')
				throw new Error('A finished match is required');
			return (
				await Promise.all(
					match.players.map((p) => rebuildStats(controllerOf(match, p.id))),
				)
			).flat();
		},
		get: (id: string) => storage.get<Profile>('profiles', id),
		/** Profiles in leaderboard order. */
		async list({ limit, after }: ListProfilesFilter = {}): Promise<Profile[]> {
			assertLimit(limit);
			return (await storage.find<Profile>('profiles'))
				.filter((profile) => !after || byRank(after, profile) < 0)
				.sort(byRank)
				.slice(0, limit);
		},
		update: (id: string, updates: UpdateProfileInput): Promise<Profile> =>
			retryOnConflict(async () => {
				const current = await ensure(id, updates);
				const next: Profile = {
					...current,
					version: current.version + 1,
					displayName: updates.displayName ?? current.displayName,
					avatarUrl:
						updates.avatarUrl === undefined
							? current.avatarUrl
							: updates.avatarUrl,
					metadata:
						updates.metadata === undefined
							? current.metadata
							: { ...current.metadata, ...updates.metadata },
					updatedAt: Date.now(),
				};
				await storage.update('profiles', next, current.version);
				await publish(next);
				return next;
			}, 'Concurrent profile updates'),
		subscribe(
			id: string,
			callback: (profile: Profile) => void | Promise<void>,
			options?: SubscriptionOptions,
		): Unsubscribe {
			return realtime.subscribe(profileChannel(id), callback, options);
		},
	};
};
export type ProfilesService = ReturnType<typeof createProfilesService>;

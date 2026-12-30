import {
	applyRecords,
	defaultRandomProvider,
	type Game,
	type GameResult,
	initialMatch,
	type Match,
	type MatchStatus,
	type MoveMap,
	type MoveRecord,
	type PlayerRef,
	resolveRandomProvider,
	restoreMatch,
	startClock,
	type TurnState,
} from '../engine/index.js';
import { jsonClone } from '../store/json.js';
import { diffState } from './diff.js';

export interface SnapshotMeta {
	label?: string;
	createdAt: number;
	/** Timeline step the snapshot was taken at, when not the live match. */
	step?: number;
}

/**
 * Versioned, JSON-serializable export of a match: the replayable log
 * (players/config/seed/history) plus the raw state as a fallback.
 */
export interface MatchSnapshot<TState = unknown, TConfig = unknown> {
	format: 'bame.snapshot';
	version: 1;
	game: string;
	rulesVersion: string;
	randomProviderId: string;
	players: string[];
	/** Who controls each seat that was handed to someone else, by player ID. */
	controllers?: Record<string, string>;
	config: TConfig;
	seed: string;
	/** The match's creation time (replays start from it). Absent in older snapshots. */
	createdAt?: number;
	history: MoveRecord[];
	state: TState;
	turn: TurnState;
	rngState: number;
	status: MatchStatus;
	result?: GameResult;
	/** Thinking time each player had left, if the game has a time bank. */
	banks?: Record<string, number>;
	meta?: SnapshotMeta;
}

export function exportSnapshot<TState, TConfig>(
	game: { name: string },
	match: Match<TState, TConfig>,
	meta: Partial<SnapshotMeta> = {},
): MatchSnapshot<TState, TConfig> {
	if (match.game !== game.name)
		throw new Error(
			`Match belongs to game "${match.game}", not "${game.name}"`,
		);
	const handedOver = match.players.flatMap(({ id, userId }) =>
		userId ? [[id, userId] as const] : [],
	);
	return jsonClone({
		format: 'bame.snapshot',
		version: 1,
		game: match.game,
		rulesVersion: match.rulesVersion,
		randomProviderId: match.randomProviderId,
		players: match.players.map((p) => p.id),
		...(handedOver.length > 0
			? { controllers: Object.fromEntries(handedOver) }
			: {}),
		config: match.config,
		seed: match.seed,
		createdAt: match.createdAt,
		history: match.history,
		state: match.state,
		turn: match.turn,
		rngState: match.rngState,
		status: match.status,
		...(match.result ? { result: match.result } : {}),
		...(match.banks ? { banks: match.banks } : {}),
		meta: { ...meta, createdAt: meta.createdAt ?? Date.now() },
	});
}

export interface ImportSnapshotResult<TState, TConfig> {
	match: Match<TState, TConfig>;
	/** `'replay'`: rebuilt exactly from the log. `'state'`: restored from raw state. */
	via: 'replay' | 'state';
	/** Why the log could not be used, when `via === 'state'`. */
	error?: string;
}

export function isMatchSnapshot(value: unknown): value is MatchSnapshot {
	return (
		typeof value === 'object' &&
		value !== null &&
		(value as { format?: unknown }).format === 'bame.snapshot'
	);
}

/**
 * Import a snapshot: replay its log first (exact and small); if the rules or
 * random provider changed, a move no longer applies, or the replay diverges
 * from the recorded state, fall back to the raw state via `restoreMatch`.
 */
export function importSnapshot<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	snapshot: MatchSnapshot<TState, TConfig>,
	options: { id?: string; now?: number } = {},
): ImportSnapshotResult<TState, TConfig> {
	if (!isMatchSnapshot(snapshot) || snapshot.version !== 1)
		throw new Error('Unsupported snapshot format');
	if (snapshot.game !== game.name)
		throw new Error(
			`Snapshot belongs to game "${snapshot.game}", not "${game.name}"`,
		);
	const now = options.now ?? Date.now();
	const id = options.id ?? globalThis.crypto.randomUUID();
	const players: PlayerRef[] = snapshot.players.map((playerId, index) => ({
		id: playerId,
		index,
		...(snapshot.controllers?.[playerId]
			? { userId: snapshot.controllers[playerId] }
			: {}),
	}));
	const createdAt = snapshot.createdAt ?? snapshot.meta?.createdAt ?? now;

	let error: string;
	const rulesVersion = game.rulesVersion ?? '1';
	if (!resolveRandomProvider(game, snapshot.randomProviderId))
		error = `Random provider changed (${snapshot.randomProviderId} → ${(game.randomProvider ?? defaultRandomProvider).id})`;
	else if (snapshot.rulesVersion !== rulesVersion)
		error = `Rules version changed (${snapshot.rulesVersion} → ${rulesVersion})`;
	else {
		try {
			const start = initialMatch(game, {
				id,
				players,
				config: snapshot.config,
				seed: snapshot.seed,
				randomProviderId: snapshot.randomProviderId,
				createdAt,
			});
			const replayed = applyRecords(game, start, snapshot.history);
			const diverged =
				diffState(replayed.state, snapshot.state).length > 0 ||
				diffState(replayed.turn, snapshot.turn).length > 0 ||
				diffState(replayed.result, snapshot.result).length > 0 ||
				replayed.status !== snapshot.status;
			if (!diverged) {
				const match = { ...replayed, updatedAt: now };
				const banks = snapshot.banks ?? replayed.banks;
				return {
					match: { ...match, ...startClock(game, match, banks) },
					via: 'replay',
				};
			}
			error = 'Replay diverged from the recorded state';
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		}
	}

	const match = restoreMatch(game, {
		id,
		players,
		config: snapshot.config,
		seed: snapshot.seed,
		rngState: snapshot.rngState,
		randomProviderId: snapshot.randomProviderId,
		state: snapshot.state,
		turn: snapshot.turn,
		status: snapshot.status,
		result: snapshot.result,
		history: snapshot.history,
		banks: snapshot.banks,
		createdAt,
		now,
	});
	return { match, via: 'state', error };
}

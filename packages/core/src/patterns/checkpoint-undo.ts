import type { ErrorInput } from '../engine/errors.js';
import {
	type InvalidMove,
	invalid,
	isInvalidMove,
	isTurnDirective,
	type TurnDirective,
} from '../engine/invalid.js';
import type { MoveContext, MoveMap } from '../engine/types.js';

export interface CheckpointUndoState {
	checkpoint?: string | null;
}

export interface CaptureCheckpointOptions {
	checkpointKey?: string;
	omitKeys?: readonly string[];
	turn?: number;
	playerId?: string;
}

interface CheckpointEnvelope {
	__bameCheckpoint: 1;
	turn?: number;
	playerId?: string;
	state: Record<string, unknown>;
}

function isCheckpointEnvelope(value: unknown): value is CheckpointEnvelope {
	return (
		typeof value === 'object' &&
		value !== null &&
		!Array.isArray(value) &&
		(value as { __bameCheckpoint?: unknown }).__bameCheckpoint === 1 &&
		'state' in value &&
		typeof (value as { state?: unknown }).state === 'object' &&
		(value as { state?: unknown }).state !== null
	);
}

/**
 * Capture a JSON checkpoint snapshot of `state`, omitting the checkpoint field
 * itself and any transient/non-serialized keys listed in `omitKeys`.
 */
export function captureCheckpoint<TState extends object>(
	state: TState,
	options: CaptureCheckpointOptions = {},
): string {
	const checkpointKey = options.checkpointKey ?? 'checkpoint';
	const omitted = new Set<string>([checkpointKey, ...(options.omitKeys ?? [])]);
	const rest: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(state)) {
		if (!omitted.has(key)) {
			rest[key] = value;
		}
	}
	if (options.turn !== undefined || options.playerId !== undefined) {
		const envelope: CheckpointEnvelope = {
			__bameCheckpoint: 1,
			...(options.turn !== undefined ? { turn: options.turn } : {}),
			...(options.playerId !== undefined ? { playerId: options.playerId } : {}),
			state: rest,
		};
		return JSON.stringify(envelope);
	}
	return JSON.stringify(rest);
}

/** Return `true` when `state` currently holds an undoable checkpoint snapshot. */
export function hasCheckpoint(
	state: object | null | undefined,
	checkpointKey = 'checkpoint',
): boolean {
	if (!state || typeof state !== 'object') return false;
	const value = (state as Record<string, unknown>)[checkpointKey];
	return typeof value === 'string' && value.length > 0;
}

/** Drop any stored checkpoint snapshot on `state`. */
export function clearCheckpoint(
	state: object,
	checkpointKey = 'checkpoint',
): void {
	(state as Record<string, unknown>)[checkpointKey] = null;
}

/** Return a shallow copy of `state` without the serialized checkpoint string (safe for `view()`). */
export function stripCheckpoint<
	TState extends object,
	TKey extends string = 'checkpoint',
>(
	state: TState,
	checkpointKey: TKey = 'checkpoint' as TKey,
): Omit<TState, TKey> {
	const copy: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(state)) {
		if (key !== checkpointKey) {
			copy[key] = value;
		}
	}
	return copy as Omit<TState, TKey>;
}

export interface RestoreCheckpointOptions<TState, TConfig = unknown> {
	checkpointKey?: string;
	preserveKeys?: readonly string[];
	clearWaitFor?: boolean;
	requireTurnOwner?: boolean;
	isFinished?: (state: TState) => boolean;
	canUndo?: (ctx: MoveContext<TState, TConfig>) => ErrorInput | boolean;
}

/**
 * Restore the previously captured checkpoint snapshot onto `ctx.state` without
 * replaying RNG or history, preserving non-snapshot keys and clearing `waitFor`.
 */
export function restoreCheckpoint<TState extends object, TConfig = unknown>(
	ctx: MoveContext<TState, TConfig>,
	options: RestoreCheckpointOptions<TState, TConfig> = {},
): InvalidMove | TurnDirective {
	const checkpointKey = options.checkpointKey ?? 'checkpoint';
	if (options.isFinished?.(ctx.state)) {
		return invalid({ code: 'GAME_OVER', message: 'Game is already over' });
	}
	if (
		options.requireTurnOwner !== false &&
		ctx.player.id !== ctx.turn.currentPlayerId
	) {
		return invalid({ code: 'NOT_YOUR_TURN', message: 'Not your turn' });
	}
	if (options.canUndo) {
		const check = options.canUndo(ctx);
		if (check === false) {
			return invalid({ code: 'UNDO_FORBIDDEN', message: 'Cannot undo' });
		}
		if (check !== true) {
			return invalid(check);
		}
	}

	const record = ctx.state as unknown as Record<string, unknown>;
	const raw = record[checkpointKey];
	if (typeof raw !== 'string' || raw.length === 0) {
		return invalid({ code: 'NOTHING_TO_UNDO', message: 'Nothing to undo' });
	}

	const parsed = JSON.parse(raw) as unknown;
	let snapshotState: Record<string, unknown>;
	if (isCheckpointEnvelope(parsed)) {
		if (
			(parsed.turn !== undefined && parsed.turn !== ctx.turn.number) ||
			(parsed.playerId !== undefined &&
				parsed.playerId !== ctx.turn.currentPlayerId)
		) {
			return invalid({ code: 'NOTHING_TO_UNDO', message: 'Nothing to undo' });
		}
		snapshotState = parsed.state;
	} else if (
		typeof parsed === 'object' &&
		parsed !== null &&
		!Array.isArray(parsed)
	) {
		snapshotState = parsed as Record<string, unknown>;
	} else {
		return invalid({ code: 'NOTHING_TO_UNDO', message: 'Nothing to undo' });
	}

	const preserved: Record<string, unknown> = {};
	for (const key of options.preserveKeys ?? []) {
		if (Object.hasOwn(record, key)) {
			preserved[key] = record[key];
		}
	}

	for (const key of Object.keys(record)) {
		delete record[key];
	}
	Object.assign(record, snapshotState, preserved, { [checkpointKey]: null });

	if (options.clearWaitFor !== false) {
		ctx.waitFor(null);
	}
	return ctx.keepTurn();
}

export interface WithCheckpointUndoOptions<
	TState extends object,
	TMoves extends MoveMap<TState>,
	TConfig = unknown,
> extends RestoreCheckpointOptions<TState, TConfig> {
	/** Moves allowed to capture a checkpoint before executing. Non-reversible moves drop any active checkpoint. */
	reversible?:
		| readonly (keyof TMoves & string)[]
		| ((
				ctx: MoveContext<TState, TConfig>,
				move: keyof TMoves & string,
				args: readonly unknown[],
		  ) => boolean);
	omitKeys?: readonly string[];
	/** Optional post-move predicate; returning `false` drops the captured checkpoint. */
	afterMove?: (
		ctx: MoveContext<TState, TConfig>,
		nextState: TState,
		move: keyof TMoves & string,
		args: readonly unknown[],
	) => boolean;
}

/**
 * Wrap a `MoveMap` with opt-in hidden-information-safe checkpoint snapshot undo.
 * Captures a pre-move snapshot for `reversible` moves, clears it on irreversible
 * moves or turn handoffs, and attaches an `undo` move handler.
 */
export function withCheckpointUndo<
	TState extends object,
	TMoves extends MoveMap<TState>,
	TConfig = unknown,
>(
	moves: TMoves,
	options: WithCheckpointUndoOptions<TState, TMoves, TConfig> = {},
): TMoves & {
	undo: (ctx: MoveContext<TState, TConfig>) => InvalidMove | TurnDirective;
} {
	const checkpointKey = options.checkpointKey ?? 'checkpoint';
	const omitKeys = [
		...(options.omitKeys ?? []),
		...(options.preserveKeys ?? []),
	];
	const reversibleList = Array.isArray(options.reversible)
		? new Set<string>(options.reversible)
		: undefined;
	const reversiblePredicate =
		typeof options.reversible === 'function' ? options.reversible : undefined;

	const wrapped: Record<string, unknown> = {};

	for (const [name, handler] of Object.entries(moves)) {
		wrapped[name] = (ctx: MoveContext<TState, TConfig>, ...args: unknown[]) => {
			const moveName = name as keyof TMoves & string;
			const isReversible = reversiblePredicate
				? reversiblePredicate(ctx, moveName, args)
				: reversibleList
					? reversibleList.has(moveName)
					: false;

			const before = isReversible
				? captureCheckpoint(ctx.state, {
						checkpointKey,
						omitKeys,
						turn: ctx.turn.number,
						playerId: ctx.player.id,
					})
				: null;

			const result = handler(ctx, ...args);
			if (isInvalidMove(result)) {
				return result;
			}

			const nextState = (
				result !== undefined && !isTurnDirective(result) ? result : ctx.state
			) as TState;

			const endedTurn = isTurnDirective(result) && result.action === 'end';
			const finished = options.isFinished?.(nextState) ?? false;
			const keepCheckpoint =
				before !== null &&
				!endedTurn &&
				!finished &&
				(options.afterMove
					? options.afterMove(ctx, nextState, moveName, args)
					: true);

			(nextState as Record<string, unknown>)[checkpointKey] = keepCheckpoint
				? before
				: null;

			return result;
		};
	}

	wrapped.undo = (ctx: MoveContext<TState, TConfig>) =>
		restoreCheckpoint(ctx, options);

	return wrapped as TMoves & {
		undo: (ctx: MoveContext<TState, TConfig>) => InvalidMove | TurnDirective;
	};
}

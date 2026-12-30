import {
	BameError,
	canonicalJson,
	type ErrorResult,
	isAwaitingPlayer,
	type MatchView,
	type MoveResult,
	omitUndefined,
} from '@bame/core';
import type { RankedCandidate } from './utility.js';

/** Engine move descriptor submitted through `runtime.matches.move`. */
export interface BotMove {
	move: string;
	args?: unknown[];
}

/**
 * The slice of `BameRuntime` the step runner needs. Both in-process
 * `createBame()` and remote `createBameClient()` runtimes satisfy it.
 */
export interface BotMatchRuntime {
	matches: {
		get<TView = unknown>(
			matchId: string,
			userId?: string | null,
		): Promise<MatchView<TView> | null>;
		move(input: {
			matchId: string;
			userId: string;
			move: string;
			args?: unknown[];
		}): Promise<MoveResult<unknown>>;
	};
}

/**
 * Codes that always halt the step, even if listed in `retryOn`: they signal a
 * stale match, identity or transport problem the session must surface.
 */
export const DEFAULT_FATAL_CODES: readonly string[] = [
	'CONFLICT',
	'FORBIDDEN',
	'INCOMPATIBLE_RULES',
	'INVALID_REQUEST',
	'MATCH_FINISHED',
	'NOT_A_PLAYER',
	'NOT_FOUND',
	'NOT_YOUR_TURN',
	'PLAYER_ELIMINATED',
	'REQUEST_ABORTED',
	'REQUEST_TIMEOUT',
	'UNAUTHORIZED',
	'UNKNOWN_MOVE',
];

/** Per-turn loop-guard record for one `(matchId, botId)`. */
export interface BotTurnMemory {
	turn: number;
	/** The caller's `generation` when the record started (see `RunBotStepOptions`). */
	generation: unknown;
	seen: Set<string>;
	uses: Map<string, number>;
}

/** Loop-guard state: per runtime → `(matchId, botId)` → current turn. */
export interface BotStepMemory {
	/** Record for `(matchId, botId)`, reset whenever the turn number or generation changes. */
	turn(
		runtime: object,
		matchId: string,
		botId: string,
		turn: number,
		generation?: unknown,
	): BotTurnMemory;
	readonly maxSeen: number;
	/** Forget everything recorded for a runtime (or one match on it). */
	reset(runtime: object, matchId?: string): void;
}

export interface BotStepMemoryOptions {
	/** Successful `(fingerprint, action)` attempts remembered per turn (default `128`). */
	maxSeen?: number;
	/** `(matchId, botId)` entries retained per runtime, LRU (default `256`). */
	maxEntries?: number;
}

export function createBotStepMemory(
	options: BotStepMemoryOptions = {},
): BotStepMemory {
	const { maxSeen = 128, maxEntries = 256 } = options;
	const runtimes = new WeakMap<object, Map<string, BotTurnMemory>>();
	return {
		maxSeen,
		turn(runtime, matchId, botId, turn, generation) {
			let entries = runtimes.get(runtime);
			if (!entries) {
				entries = new Map();
				runtimes.set(runtime, entries);
			}
			const key = `${matchId}\u0000${botId}`;
			let memory = entries.get(key);
			entries.delete(key);
			if (
				!memory ||
				memory.turn !== turn ||
				!Object.is(memory.generation, generation)
			)
				memory = { turn, generation, seen: new Set(), uses: new Map() };
			entries.set(key, memory);
			while (entries.size > maxEntries) {
				const oldest = entries.keys().next().value;
				if (oldest === undefined) break;
				entries.delete(oldest);
			}
			return memory;
		},
		reset(runtime, matchId) {
			if (matchId === undefined) {
				runtimes.delete(runtime);
				return;
			}
			const entries = runtimes.get(runtime);
			if (!entries) return;
			for (const key of [...entries.keys()])
				if (key.startsWith(`${matchId}\u0000`)) entries.delete(key);
		},
	};
}

const sharedMemory = createBotStepMemory();

export type BotDecision<TAction extends BotMove> =
	| TAction
	| RankedCandidate<TAction>;

export interface RunBotStepOptions<TView, TAction extends BotMove = BotMove> {
	runtime: BotMatchRuntime;
	matchId: string;
	/** The bot's user ID. Its seat is `view.playerId`, which differs once a seat is handed to it. */
	botId: string;
	/** Candidate moves best-first (typically `botActions(...)` or a search ranking). */
	decide: (
		view: MatchView<TView>,
	) => Iterable<BotDecision<TAction>> | Promise<Iterable<BotDecision<TAction>>>;
	/**
	 * Whether the bot, playing seat `playerId`, should act on this view (default
	 * core `isAwaitingPlayer`). Not asked while the bot has no seat.
	 */
	shouldAct?: (view: MatchView<TView>, playerId: string) => boolean;
	/**
	 * Extra precondition (e.g. "the trade I was asked about is still pending").
	 * Checked on the initial view and re-checked on a fresh view after every
	 * rejected attempt; the step stops quietly once it no longer holds.
	 */
	guard?: (view: MatchView<TView>) => boolean;
	/** State identity for the loop guard (default canonical JSON of `view.state`). */
	fingerprint?: (view: MatchView<TView>) => string;
	/** Rejection codes that fall through to the next candidate, for every candidate. */
	retryOn?:
		| readonly string[]
		| ((failure: ErrorResult, action: TAction) => boolean);
	/** Codes that always halt (default `DEFAULT_FATAL_CODES`). */
	fatalCodes?: readonly string[];
	/** Loop-guard storage (default: a module-wide memory keyed by `runtime`). */
	memory?: BotStepMemory;
	/**
	 * Part of the loop-guard key: a new generation starts with empty memory,
	 * like a new turn. Change it when the match is replaced in place (undo to
	 * an earlier turn, a devtools fork, import or scenario); otherwise the bot
	 * skips moves it already made from the same state in the same turn. The
	 * bot turn controller's `resetKey` (on the `runStep` context) fits here.
	 * Compared with `Object.is`.
	 */
	generation?: unknown;
}

export type BotStepResult<TView, TAction extends BotMove = BotMove> =
	| {
			status: 'moved';
			action: TAction;
			/** Projected view returned by the accepted move. */
			view: MatchView<TView>;
			/** Number of `matches.move` calls made, including rejected ones. */
			attempts: number;
	  }
	| {
			status: 'idle';
			reason: 'missing' | 'not-awaiting' | 'guard' | 'exhausted';
			attempts: number;
	  };

const isRanked = <TAction extends BotMove>(
	decision: BotDecision<TAction>,
): decision is RankedCandidate<TAction> =>
	'action' in decision && 'key' in decision && 'priority' in decision;

/**
 * Execute at most one successful bot decision through the authoritative
 * runtime. Candidates are tried best-first while:
 * - identical `(state fingerprint, action)` pairs that already succeeded this
 *   turn are skipped (stops no-op loops),
 * - `maxUsesPerTurn` budgets are respected per `usageKey`,
 * - only `retryOn` rejections fall through to the next candidate; any other
 *   rejection (and every `fatalCodes` entry) halts and throws a `BameError`.
 */
export async function runBotStep<TView, TAction extends BotMove = BotMove>(
	options: RunBotStepOptions<TView, TAction>,
): Promise<BotStepResult<TView, TAction>> {
	const {
		runtime,
		matchId,
		botId,
		shouldAct = isAwaitingPlayer,
		guard,
		fingerprint = (view) => canonicalJson(view.state),
		retryOn,
		fatalCodes = DEFAULT_FATAL_CODES,
		memory = sharedMemory,
		generation,
	} = options;
	let attempts = 0;
	const view = await runtime.matches.get<TView>(matchId, botId);
	if (!view) return { status: 'idle', reason: 'missing', attempts };
	if (view.playerId === null || !shouldAct(view, view.playerId))
		return { status: 'idle', reason: 'not-awaiting', attempts };
	if (guard && !guard(view))
		return { status: 'idle', reason: 'guard', attempts };

	const history = memory.turn(
		runtime,
		matchId,
		botId,
		view.turn.number,
		generation,
	);
	const stateKey = fingerprint(view);
	const fatal = new Set(fatalCodes);
	const canRetry = (failure: ErrorResult, decision: BotDecision<TAction>) => {
		const code = failure.code;
		if (code === undefined || fatal.has(code)) return false;
		const action = isRanked(decision) ? decision.action : decision;
		if (isRanked(decision) && decision.retryOn?.includes(code)) return true;
		if (typeof retryOn === 'function') return retryOn(failure, action);
		return retryOn?.includes(code) ?? false;
	};

	let failure: ErrorResult | undefined;
	for (const decision of await options.decide(view)) {
		const action = isRanked(decision) ? decision.action : decision;
		const actionKey = isRanked(decision) ? decision.key : canonicalJson(action);
		const usageKey =
			(isRanked(decision) ? decision.usageKey : undefined) ?? actionKey;
		const maxUses = isRanked(decision) ? decision.maxUsesPerTurn : undefined;
		if (maxUses !== undefined && (history.uses.get(usageKey) ?? 0) >= maxUses)
			continue;
		const attempt = `${stateKey}\u0000${actionKey}`;
		if (history.seen.has(attempt)) continue;
		attempts++;
		const result = await runtime.matches.move({
			matchId,
			userId: botId,
			move: action.move,
			...omitUndefined({ args: action.args }),
		});
		if (result.ok) {
			history.uses.set(usageKey, (history.uses.get(usageKey) ?? 0) + 1);
			history.seen.add(attempt);
			while (history.seen.size > memory.maxSeen) {
				const oldest = history.seen.values().next().value;
				if (oldest === undefined) break;
				history.seen.delete(oldest);
			}
			return {
				status: 'moved',
				action,
				view: result.view as MatchView<TView>,
				attempts,
			};
		}
		failure = result;
		if (guard) {
			const latest = await runtime.matches.get<TView>(matchId, botId);
			if (!latest || !guard(latest))
				return { status: 'idle', reason: 'guard', attempts };
		}
		if (!canRetry(result, decision)) break;
	}
	if (failure)
		throw new BameError({
			code: failure.code ?? 'INTERNAL_ERROR',
			...omitUndefined({ params: failure.params }),
			message: failure.error,
		});
	return { status: 'idle', reason: 'exhausted', attempts };
}

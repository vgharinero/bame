import { omitUndefined } from '../store/json.js';
import { rulesPlayer } from './seats.js';
import { awaitingPlayers, isAwaitingPlayer } from './turn.js';
import type {
	ClockLimits,
	Game,
	Match,
	MatchClock,
	MatchView,
	MoveMap,
	MoveRecord,
	TimeoutAction,
	TurnTimeoutContext,
} from './types.js';

/** What a player whose bank ran out gets to go on with, so a match never waits zero time. */
const MIN_REFILL_MS = 10_000;

type TimedMatch<TState, TConfig> = Pick<
	Match<TState, TConfig>,
	'status' | 'state' | 'players' | 'turn' | 'config'
>;

/** The wall-clock part of a match, which replays do not compare. */
type ClockFields = Pick<Match, 'deadline' | 'clock' | 'banks'>;

const NO_CLOCK: ClockFields = {
	deadline: undefined,
	clock: undefined,
	banks: undefined,
};

type Limit<TState, TConfig> =
	| number
	| ((ctx: TurnTimeoutContext<TState, TConfig>) => number | undefined);

const timeoutContext = <TState, TConfig>(
	match: TimedMatch<TState, TConfig>,
): TurnTimeoutContext<TState, TConfig> =>
	structuredClone({
		state: match.state,
		players: match.players.map(rulesPlayer),
		turn: match.turn,
		config: match.config,
	});

const resolveMs = <TState, TConfig>(
	limit: Limit<TState, TConfig> | undefined,
	match: TimedMatch<TState, TConfig>,
): number | undefined => {
	const ms = typeof limit === 'function' ? limit(timeoutContext(match)) : limit;
	return ms !== undefined && Number.isFinite(ms) && ms > 0
		? Math.ceil(ms)
		: undefined;
};

const isAsking = (turn: Match['turn']) => Boolean(turn.waitingFor?.length);

const after = (now: number, ms: number | undefined) =>
	ms === undefined ? undefined : now + ms;

/**
 * Time left after its owner took back what stopped the clock. The wait counts,
 * but costs at most half: they never lose the turn for it, yet repeating it
 * runs the clock down.
 */
const takeBack = (leftMs: number, waitedMs: number) =>
	Math.max(leftMs - Math.max(0, waitedMs), Math.floor(leftMs / 2));

/**
 * Thinking time `playerId` has left in milliseconds, or `undefined` when the
 * match has no time bank. Works on a `Match` or a view, so clients can draw
 * every player's clock by calling it on each tick.
 */
export const bankLeft = (
	match: Pick<
		Match | MatchView,
		'status' | 'turn' | 'banks' | 'deadline' | 'updatedAt'
	>,
	playerId: string,
	now: number = Date.now(),
): number | undefined => {
	const bank = match.banks?.[playerId];
	if (bank === undefined || !isAwaitingPlayer(match, playerId)) return bank;
	// Nobody pays for the time the server took to act after the deadline.
	const until = Math.min(now, match.deadline ?? now);
	return Math.max(0, bank - Math.max(0, until - match.updatedAt));
};

const banksAt = (match: Match, now: number): Match['banks'] =>
	match.banks &&
	Object.fromEntries(
		Object.keys(match.banks).map((id) => [id, bankLeft(match, id, now) ?? 0]),
	);

/** Attach the clock of a match whose `updatedAt` is now. */
const withDeadline = (
	match: Pick<Match, 'status' | 'turn' | 'updatedAt'>,
	clock: MatchClock,
	banks: Match['banks'],
): ClockFields => {
	if (match.status !== 'active')
		return { deadline: undefined, clock: undefined, banks };
	const due = awaitingPlayers(match.turn).flatMap((id) =>
		banks?.[id] === undefined ? [] : [match.updatedAt + banks[id]],
	);
	if (clock.limitAt !== undefined) due.push(clock.limitAt);
	return {
		deadline: due.length > 0 ? Math.min(...due) : undefined,
		clock: omitUndefined(clock),
		banks,
	};
};

/** The full limit of a turn or question that starts now. */
const openLimits = <TState, TMoves extends MoveMap<TState>, TConfig, TView>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
): ClockLimits => ({
	limitAt: after(match.updatedAt, resolveMs(game.turnTimeout?.ms, match)),
	...(isAsking(match.turn) ? { paused: { since: match.updatedAt } } : {}),
});

/**
 * Start the clock of a new, restored or branched match at its `updatedAt`:
 * a full limit for the current turn or question, and the given banks (default:
 * full ones).
 */
export const startClock = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	banks?: Match['banks'],
): ClockFields => {
	const { turnTimeout } = game;
	if (!turnTimeout) return NO_CLOCK;
	const bankMs = resolveMs(turnTimeout.bank?.ms, match);
	return withDeadline(
		match,
		openLimits(game, match),
		bankMs === undefined
			? undefined
			: (banks ??
					(match.status === 'active'
						? Object.fromEntries(match.players.map(({ id }) => [id, bankMs]))
						: undefined)),
	);
};

const limitsOf = ({ clock, deadline }: Match): ClockLimits =>
	// Matches stored before `clock` existed had no other limit than their deadline.
	clock
		? { limitAt: clock.limitAt, paused: clock.paused }
		: { limitAt: deadline };

/** Awaited players who have acted this turn, once `record` is played in `match`. */
const actedAfter = (match: Match, record: MoveRecord): string[] => {
	const others = (match.clock?.acted ?? []).filter(
		(id) => id !== record.playerId,
	);
	return !record.timedOut && isAwaitingPlayer(match, record.playerId)
		? [...others, record.playerId]
		: others;
};

const addToBanks = (
	banks: Match['banks'],
	ids: readonly string[],
	ms: number,
): Match['banks'] =>
	banks &&
	Object.fromEntries(
		Object.entries(banks).map(([id, left]) => [
			id,
			ids.includes(id) ? Math.max(0, left + ms) : left,
		]),
	);

/** How the turn or question limit goes on when `actorId` turns `from` into `to`, in the same turn. */
const moveLimit = <TState, TMoves extends MoveMap<TState>, TConfig, TView>(
	game: Game<TState, TMoves, TConfig, TView>,
	from: Match<TState, TConfig>,
	to: Match<TState, TConfig>,
	actorId: string,
	{ askedAgain = false, ranOut = false } = {},
): ClockLimits => {
	const now = to.updatedAt;
	const { limitAt, paused } = limitsOf(from);
	const isOwner = actorId === from.turn.currentPlayerId;
	const limitMs = (match: TimedMatch<TState, TConfig>) =>
		resolveMs(game.turnTimeout?.ms, match);
	const waited = Math.min(now, from.deadline ?? now) - (paused?.since ?? now);

	if (!isAsking(from.turn)) {
		if (!isAsking(to.turn))
			return { limitAt: ranOut ? after(now, limitMs(to)) : limitAt };
		const leftMs =
			ranOut || limitAt === undefined ? undefined : Math.max(0, limitAt - now);
		return { limitAt: after(now, limitMs(to)), paused: { since: now, leftMs } };
	}
	if (!isAsking(to.turn)) {
		const leftMs = paused?.leftMs;
		if (leftMs === undefined) return { limitAt: after(now, limitMs(to)) };
		return { limitAt: now + (isOwner ? takeBack(leftMs, waited) : leftMs) };
	}
	// A player whose limit ran out and is still awaited gets another period.
	if (!askedAgain && !(ranOut && isAwaitingPlayer(to, actorId)))
		return { limitAt, paused };
	let leftMs = paused?.leftMs;
	if (isOwner) {
		const { waitingFor: _, ...turn } = to.turn;
		leftMs ??= limitMs({ ...to, turn });
		if (leftMs !== undefined) leftMs = takeBack(leftMs, waited);
	}
	// An owner with no turn left cannot keep it alive by asking again.
	const spent = isOwner && leftMs === 0 && !ranOut;
	return {
		limitAt: spent ? limitAt : after(now, limitMs(to)),
		paused: { since: now, leftMs },
	};
};

/** The clock after `record` turned `previous` into `next`. */
export const nextClock = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	previous: Match<TState, TConfig>,
	next: Match<TState, TConfig>,
	record: MoveRecord,
	{ askedAgain = false } = {},
): ClockFields => {
	const { turnTimeout } = game;
	if (!turnTimeout) return NO_CLOCK;
	const now = next.updatedAt;
	const actorId = record.playerId;
	const incrementMs = resolveMs(turnTimeout.bank?.incrementMs, next) ?? 0;

	let banks = banksAt(previous, now);
	const bankEmpty = Boolean(record.timedOut) && banks?.[actorId] === 0;
	if (bankEmpty && record.kind !== 'forfeit')
		banks = addToBanks(banks, [actorId], Math.max(incrementMs, MIN_REFILL_MS));
	if (next.status !== 'active') return withDeadline(next, {}, banks);

	const undo = game.turn?.allowUndo ? { before: limitsOf(previous) } : {};
	const acted =
		banks && incrementMs > 0 ? actedAfter(previous, record) : undefined;
	if (next.turn.number === previous.turn.number) {
		const ranOut = Boolean(record.timedOut) && !bankEmpty;
		const limits = moveLimit(game, previous, next, actorId, {
			askedAgain,
			ranOut,
		});
		return withDeadline(next, { ...limits, acted, ...undo }, banks);
	}
	return withDeadline(
		next,
		{ ...openLimits(game, next), ...undo },
		acted ? addToBanks(banks, acted, incrementMs) : banks,
	);
};

/**
 * The clock after undoing the last move of `match`, which leaves `next`. Time
 * already spent stays spent, and an increment that move earned is taken back.
 */
export const undoneClock = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	next: Match<TState, TConfig>,
	undone: MoveRecord,
): ClockFields => {
	const { turnTimeout } = game;
	if (!turnTimeout) return NO_CLOCK;
	const now = next.updatedAt;
	const incrementMs = resolveMs(turnTimeout.bank?.incrementMs, next) ?? 0;
	const reopened = next.turn.number !== match.turn.number;
	const { before } = match.clock ?? {};
	let limits: ClockLimits;
	if (before) {
		const { limitAt, paused } = before;
		const stopped =
			limitAt !== undefined && limitAt !== limitsOf(match).limitAt;
		limits = {
			limitAt: stopped
				? now +
					takeBack(
						Math.max(0, limitAt - match.updatedAt),
						now - match.updatedAt,
					)
				: limitAt,
			paused,
		};
	} else
		limits = reopened
			? openLimits(game, next)
			: moveLimit(game, match, next, undone.playerId);
	const banks = banksAt(match, now);
	return withDeadline(
		next,
		// Who had acted does not depend on time, so the replayed list is right.
		{ ...limits, acted: next.clock?.acted },
		reopened
			? addToBanks(banks, actedAfter(next, undone), -incrementMs)
			: banks,
	);
};

/** `true` when an active match has passed its deadline. */
export const isOverdue = (
	match: Pick<Match, 'status' | 'deadline'>,
	now: number = Date.now(),
): boolean =>
	match.status === 'active' &&
	match.deadline !== undefined &&
	now >= match.deadline;

/** The next player an overdue match acts for and what the game does for them. */
export const nextTimeout = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
):
	| { playerId: string; action: TimeoutAction<keyof TMoves & string> }
	| undefined => {
	const awaited = awaitingPlayers(match.turn);
	const { deadline } = match;
	const bankEmpty =
		deadline === undefined
			? undefined
			: awaited.find((id) => bankLeft(match, id, deadline) === 0);
	const playerId = bankEmpty ?? awaited[0];
	const player = match.players.find((p) => p.id === playerId);
	if (!game.turnTimeout || !player) return undefined;
	return {
		playerId,
		action: game.turnTimeout.action({
			...timeoutContext(match),
			player: rulesPlayer(player),
			clock: bankEmpty === undefined ? 'turn' : 'bank',
		}),
	};
};

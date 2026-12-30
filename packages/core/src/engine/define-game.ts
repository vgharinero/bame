import type { ErrorInput } from './errors.js';
import type { RandomProvider } from './random.js';
import type {
	EndIfContext,
	FirstTurn,
	FirstTurnContext,
	ForfeitHandler,
	Game,
	GameResult,
	MatchView,
	MoveCheck,
	MoveHandler,
	PlayerConfig,
	SetupContext,
	TurnOptions,
	TurnTimeout,
	ViewContext,
} from './types.js';

export const normalizePlayers = (config: PlayerConfig) => {
	if (typeof config === 'number') {
		if (!Number.isInteger(config) || config < 1) {
			throw new Error('players count must be a positive integer');
		}
		return { minPlayers: config, maxPlayers: config };
	}
	if (
		!Number.isInteger(config.min) ||
		!Number.isInteger(config.max) ||
		config.min < 1 ||
		config.max < config.min
	) {
		throw new Error('players bounds must satisfy 1 <= min <= max');
	}
	return { minPlayers: config.min, maxPlayers: config.max };
};

/**
 * Define a turn-based game with full TypeScript inference for state, moves,
 * configuration, and per-player view.
 */
export const defineGame = <
	TState,
	// biome-ignore lint/suspicious/noExplicitAny: preserve specific move parameter tuples
	TMoves extends Record<string, (...args: any[]) => any>,
	TConfig = unknown,
	TView = NoInfer<TState>,
>(spec: {
	name: string;
	rulesVersion?: string;
	randomProvider?: RandomProvider;
	validateConfig?: (config: NoInfer<TConfig>) => ErrorInput | undefined;
	playerBounds?: (config: NoInfer<TConfig>) => PlayerConfig | undefined;
	validateArgs?: (
		move: keyof TMoves & string,
		args: readonly unknown[],
	) => ErrorInput | undefined;
	checkMove?: (
		view: MatchView<NoInfer<TView>>,
		move: keyof TMoves & string,
		args: readonly unknown[],
	) => MoveCheck;
	players: PlayerConfig;
	setup: (ctx: SetupContext<TConfig>) => TState;
	moves: TMoves &
		// biome-ignore lint/suspicious/noExplicitAny: preserve move args
		Record<string, MoveHandler<NoInfer<TState>, any[], NoInfer<TConfig>>>;
	endIf?: (
		ctx: EndIfContext<NoInfer<TState>, NoInfer<TConfig>>,
	) => GameResult | undefined;
	view?: (ctx: ViewContext<NoInfer<TState>, NoInfer<TConfig>>) => TView;
	publicState?: boolean;
	turn?: TurnOptions<keyof TMoves & string>;
	firstTurn?: (
		ctx: FirstTurnContext<NoInfer<TState>, NoInfer<TConfig>>,
	) => FirstTurn | undefined;
	onForfeit?: ForfeitHandler<NoInfer<TState>, NoInfer<TConfig>>;
	turnTimeout?: TurnTimeout<
		NoInfer<TState>,
		keyof TMoves & string,
		NoInfer<TConfig>
	>;
}): Game<TState, TMoves, TConfig, TView> => {
	if (!spec.name || typeof spec.name !== 'string') {
		throw new Error('Game name must be a non-empty string');
	}
	if (spec.turnTimeout && !spec.turnTimeout.ms && !spec.turnTimeout.bank) {
		throw new Error('turnTimeout needs ms, bank or both');
	}
	const { minPlayers, maxPlayers } = normalizePlayers(spec.players);

	return {
		...spec,
		minPlayers,
		maxPlayers,
	};
};

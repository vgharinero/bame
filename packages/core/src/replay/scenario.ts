import {
	applyMove,
	awaitingPlayers,
	createMatch,
	type Game,
	type Match,
	type MoveArgs,
	type MoveMap,
} from '../engine/index.js';
import type { Text } from '../patterns/messages.js';

/**
 * One scripted move: `[playerId, move, ...args]`, or `[move, ...args]` to act
 * as the first player the match is waiting on. Sandbox edits are just moves
 * (`['p1', 'sandboxEdit', 'risk:set-armies', { ... }]`).
 */
export type ScenarioStep = readonly [string, ...unknown[]];

export interface ScenarioDefinition<TConfig = unknown> {
	id: string;
	label: Text;
	players: string[];
	config?: TConfig;
	seed?: string;
	script: readonly ScenarioStep[];
}

export interface Scenario<
	TState = unknown,
	TMoves extends MoveMap<TState> = MoveMap<TState>,
	TConfig = unknown,
	TView = unknown,
> extends ScenarioDefinition<TConfig> {
	game: Game<TState, TMoves, TConfig, TView>;
}

export class ScenarioError extends Error {
	readonly scenario: string;
	/** 0-based index of the failing script step. */
	readonly step: number;
	readonly code?: string;
	constructor(scenario: string, step: number, message: string, code?: string) {
		super(`Scenario "${scenario}" failed at step ${step}: ${message}`);
		this.name = 'ScenarioError';
		this.scenario = scenario;
		this.step = step;
		this.code = code;
	}
}

/** Declare an authored history: players, config, seed and a move script. */
export function defineScenario<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	definition: ScenarioDefinition<TConfig>,
): Scenario<TState, TMoves, TConfig, TView> {
	if (!definition.id) throw new Error('Scenario id must be non-empty');
	return { ...definition, game };
}

/**
 * Play a scenario's script from setup and return the resulting match.
 * Throws a `ScenarioError` carrying the failing step index.
 */
export function runScenario<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	scenario: Scenario<TState, TMoves, TConfig, TView>,
	options: { seed?: string; now?: number; id?: string } = {},
): Match<TState, TConfig> {
	const { game } = scenario;
	const now = options.now ?? Date.now();
	let match = createMatch(game, {
		...(options.id ? { id: options.id } : {}),
		players: scenario.players,
		config: scenario.config,
		seed: options.seed ?? scenario.seed ?? `scenario:${scenario.id}`,
		now,
	});
	const seats = new Set(scenario.players);
	scenario.script.forEach((entry, index) => {
		const [first, ...rest] = entry;
		const explicit = seats.has(first);
		const playerId = explicit ? first : awaitingPlayers(match.turn)[0];
		const [move, ...args] = explicit ? rest : [first, ...rest];
		if (typeof move !== 'string')
			throw new ScenarioError(scenario.id, index, 'Missing move name');
		const outcome = applyMove(
			game,
			match,
			playerId,
			move as keyof TMoves & string,
			args as MoveArgs<TMoves[keyof TMoves & string]>,
			now,
		);
		if (!outcome.ok)
			throw new ScenarioError(scenario.id, index, outcome.error, outcome.code);
		match = outcome.match;
	});
	return match;
}

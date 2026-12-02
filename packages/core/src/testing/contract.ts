import type { GameRandom } from '../engine/random.js';
import { createGameRandom } from '../engine/random.js';
import { createMatch } from '../engine/runner.js';
import type { Game, MoveMap } from '../engine/types.js';
import { createBame } from '../services/create-bame.js';
import { assertJson, canonicalJson, jsonClone } from '../store/json.js';
import { type Simulation, simulate } from '../testing.js';

export interface ContractConfigCase<TConfig = unknown> {
	label: string;
	config: TConfig;
	playerCount?: number;
}

export interface SampledMove<TMoveName extends string = string> {
	playerId: string;
	move: TMoveName;
	args: unknown[];
}

export type TestSuiteFn = (name: string, fn: () => void) => void;
export type TestCaseFn = (name: string, fn: () => void | Promise<void>) => void;

export interface GameContractSpec<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = unknown,
	TView = TState,
> {
	/** Optional suite label; defaults to `game.name` */
	name?: string;
	game: Game<TState, TMoves, TConfig, TView>;
	/** Valid player counts to verify; defaults to `[minPlayers, maxPlayers]` */
	validPlayerCounts?: readonly number[];
	/** Sample configurations to test; defaults to `[undefined]` */
	configs?: readonly ContractConfigCase<TConfig>[];
	/** Seeds for determinism & fuzz checks */
	seeds?: readonly string[];
	/** Optional legal-move sampler for seeded fuzz walks */
	sampleMove?: (
		sim: Simulation<TState, TMoves, TConfig, TView>,
		rng: GameRandom,
	) => SampledMove<keyof TMoves & string> | null;
	/** Maximum steps per seed during fuzz walk (default: 40) */
	fuzzSteps?: number;
	/** Run full `createBame` lobby -> match -> forfeit lifecycle smoke check (default: true) */
	runtimeSmoke?: boolean;
	describe?: TestSuiteFn;
	it?: TestCaseFn;
}

function assertCondition(
	condition: unknown,
	message: string,
): asserts condition {
	if (!condition) {
		throw new Error(`Game contract assertion failed: ${message}`);
	}
}

function assertDeepJsonEqual(
	actual: unknown,
	expected: unknown,
	label: string,
): void {
	const actualJson = canonicalJson(actual);
	const expectedJson = canonicalJson(expected);
	if (actualJson !== expectedJson) {
		throw new Error(
			`Game contract assertion failed (${label}): expected ${expectedJson}, got ${actualJson}`,
		);
	}
}

function assertThrows(fn: () => unknown, message: string): void {
	let threw = false;
	try {
		fn();
	} catch {
		threw = true;
	}
	assertCondition(threw, message);
}

function mutateValueCopy(value: unknown): void {
	if (!value || typeof value !== 'object') return;
	if (Array.isArray(value)) {
		value.push('__contract_mutated__');
		for (const item of value) mutateValueCopy(item);
		return;
	}
	const record = value as Record<string, unknown>;
	record.__contractMutated = true;
	for (const key of Object.keys(record)) {
		if (key !== '__contractMutated') {
			mutateValueCopy(record[key]);
		}
	}
}

function makePlayers(count: number): string[] {
	return Array.from({ length: count }, (_, idx) => `p${idx + 1}`);
}

/**
 * Reusable Technology Compatibility Kit (TCK) verifying universal `@bame/core`
 * engine & lifecycle invariants for any `defineGame(...)` definition.
 */
export function defineGameContract<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = unknown,
	TView = TState,
>(spec: GameContractSpec<TState, TMoves, TConfig, TView>): void {
	const globals = globalThis as typeof globalThis & {
		describe?: TestSuiteFn;
		it?: TestCaseFn;
	};
	const describeFn = spec.describe ?? globals.describe;
	const itFn = spec.it ?? globals.it;
	if (!describeFn || !itFn) {
		throw new Error(
			'defineGameContract requires global describe/it (e.g. Vitest globals) or explicit spec.describe / spec.it',
		);
	}

	const { game } = spec;
	const suiteName = spec.name ?? game.name;
	const seeds =
		spec.seeds && spec.seeds.length > 0
			? spec.seeds
			: ['contract-seed-1', 'contract-seed-2'];
	const configs: readonly ContractConfigCase<TConfig>[] =
		spec.configs && spec.configs.length > 0
			? spec.configs
			: [{ label: 'default', config: undefined as TConfig }];
	const defaultCounts = Array.from(
		new Set([game.minPlayers, game.maxPlayers]),
	).sort((a, b) => a - b);
	const validCounts =
		spec.validPlayerCounts && spec.validPlayerCounts.length > 0
			? spec.validPlayerCounts
			: defaultCounts;
	const fuzzSteps = spec.fuzzSteps ?? 40;
	const runRuntimeSmoke = spec.runtimeSmoke ?? true;

	const countForConfig = (c: ContractConfigCase<TConfig>) =>
		c.playerCount ?? validCounts[0] ?? game.minPlayers;

	describeFn(`@bame/core contract: ${suiteName}`, () => {
		itFn(
			'validates player-count bounds and produces deterministic setup',
			() => {
				const baseConfig = configs[0].config;
				if (game.minPlayers > 1) {
					assertThrows(
						() =>
							createMatch(game, {
								players: makePlayers(game.minPlayers - 1),
								config: baseConfig,
								seed: seeds[0],
							}),
						`should reject fewer than ${game.minPlayers} players`,
					);
				}
				assertThrows(
					() =>
						createMatch(game, {
							players: makePlayers(game.maxPlayers + 1),
							config: baseConfig,
							seed: seeds[0],
						}),
					`should reject more than ${game.maxPlayers} players`,
				);
				if (game.maxPlayers >= 2) {
					assertThrows(
						() =>
							createMatch(game, {
								players: Array.from(
									{ length: Math.max(2, game.minPlayers) },
									() => 'dup',
								),
								config: baseConfig,
								seed: seeds[0],
							}),
						'should reject duplicate player IDs',
					);
				}

				for (const count of validCounts) {
					const players = makePlayers(count);
					const m1 = createMatch(game, {
						players,
						config: baseConfig,
						seed: seeds[0],
					});
					const m2 = createMatch(game, {
						players,
						config: baseConfig,
						seed: seeds[0],
					});
					assertCondition(
						m1.status === 'active',
						'initial match must be active',
					);
					assertCondition(
						m1.turn.number === 1,
						'initial turn number must be 1',
					);
					assertCondition(
						players.includes(m1.turn.currentPlayerId),
						'initial currentPlayerId must be a valid player',
					);
					assertDeepJsonEqual(m1.state, m2.state, 'deterministic setup state');
					assertDeepJsonEqual(m1.turn, m2.turn, 'deterministic setup turn');
					assertCondition(
						m1.rngState === m2.rngState,
						'deterministic setup rngState',
					);
				}
			},
		);

		itFn(
			'keeps state and projected views JSON wire-safe without leaking engine internals',
			() => {
				for (const configCase of configs) {
					const players = makePlayers(countForConfig(configCase));
					const sim = simulate(game, {
						players,
						config: configCase.config,
						seed: seeds[0],
					});

					assertJson(sim.state, 'state');
					assertDeepJsonEqual(
						JSON.parse(JSON.stringify(sim.state)),
						sim.state,
						`state JSON round-trip (${configCase.label})`,
					);

					for (const viewer of [...players, null]) {
						const view = sim.view(viewer);
						assertJson(view.state, `view(${String(viewer)}).state`);
						assertDeepJsonEqual(
							JSON.parse(JSON.stringify(view.state)),
							view.state,
							`view JSON round-trip (${configCase.label}, ${String(viewer)})`,
						);
						assertCondition(
							!('seed' in view) && !('rngState' in view),
							'MatchView must never leak seed or rngState',
						);
					}
				}
			},
		);

		itFn('isolates engine state and match metadata from view mutations', () => {
			const configCase = configs[0];
			const players = makePlayers(countForConfig(configCase));
			const sim = simulate(game, {
				players,
				config: configCase.config,
				seed: seeds[0],
			});
			const stateBefore = jsonClone(sim.state);
			const turnBefore = jsonClone(sim.turn);
			const playersBefore = jsonClone(sim.match.players);

			const view = sim.view(players[0]);
			mutateValueCopy(view.state);
			mutateValueCopy(view.players);
			mutateValueCopy(view.turn);

			assertDeepJsonEqual(
				sim.state,
				stateBefore,
				'sim.state unaffected by view mutation',
			);
			assertDeepJsonEqual(
				sim.turn,
				turnBefore,
				'sim.turn unaffected by view mutation',
			);
			assertDeepJsonEqual(
				sim.match.players,
				playersBefore,
				'sim.match.players unaffected by view mutation',
			);
		});

		itFn(
			'rolls back state and turn atomically on unknown, non-player, non-JSON, and unauthorized out-of-turn moves',
			() => {
				const configCase = configs[0];
				const count = Math.max(game.minPlayers, countForConfig(configCase));
				const players = makePlayers(count);
				const sim = simulate(game, {
					players,
					config: configCase.config,
					seed: seeds[0],
				});

				const stateBefore = jsonClone(sim.state);
				const turnBefore = jsonClone(sim.turn);
				const active = sim.turn.currentPlayerId;

				const unknownOutcome = sim.move(
					active,
					'__bame_nonexistent_move__' as keyof TMoves & string,
					...([] as never),
				);
				assertCondition(
					!unknownOutcome.ok && unknownOutcome.code === 'UNKNOWN_MOVE',
					'unknown move must return UNKNOWN_MOVE',
				);
				assertDeepJsonEqual(sim.state, stateBefore, 'rollback on unknown move');
				assertDeepJsonEqual(
					sim.turn,
					turnBefore,
					'turn rollback on unknown move',
				);

				const moveNames = Object.keys(game.moves) as (keyof TMoves & string)[];
				if (moveNames.length > 0) {
					const firstMove = moveNames[0];
					const outsiderOutcome = sim.move(
						'__bame_outsider__',
						firstMove,
						...([] as never),
					);
					assertCondition(
						!outsiderOutcome.ok && outsiderOutcome.code === 'NOT_A_PLAYER',
						'non-player move must return NOT_A_PLAYER',
					);

					const nonJsonOutcome = sim.move(
						active,
						firstMove,
						...([Number.NaN] as never),
					);
					assertCondition(
						!nonJsonOutcome.ok,
						'non-JSON move args must return { ok: false }',
					);
					assertDeepJsonEqual(
						sim.state,
						stateBefore,
						'rollback on non-JSON arg',
					);

					if (players.length >= 2 && game.turn?.allowOutOfTurn !== true) {
						const outOfTurnSet = Array.isArray(game.turn?.allowOutOfTurn)
							? new Set(game.turn.allowOutOfTurn)
							: new Set<string>();
						const restrictedMove = moveNames.find((m) => !outOfTurnSet.has(m));
						const nonActive = players.find(
							(p) => p !== active && !sim.turn.waitingFor?.includes(p),
						);
						if (restrictedMove && nonActive) {
							const turnOutcome = sim.move(
								nonActive,
								restrictedMove,
								...([] as never),
							);
							assertCondition(
								!turnOutcome.ok && turnOutcome.code === 'NOT_YOUR_TURN',
								'unauthorized out-of-turn move must return NOT_YOUR_TURN',
							);
							assertDeepJsonEqual(
								sim.state,
								stateBefore,
								'rollback on NOT_YOUR_TURN',
							);
							assertDeepJsonEqual(
								sim.turn,
								turnBefore,
								'turn rollback on NOT_YOUR_TURN',
							);
						}
					}
				}
			},
		);

		itFn('freezes state and rejects moves once the match finishes', () => {
			const configCase = configs[0];
			const players = makePlayers(countForConfig(configCase));
			const sim = simulate(game, {
				players,
				config: configCase.config,
				seed: seeds[0],
			});

			const forfeitOutcome = sim.forfeit(players[0]);
			assertCondition(
				forfeitOutcome.ok,
				'forfeit must succeed on active match',
			);
			assertCondition(
				sim.status === 'finished',
				'status must be finished after forfeit',
			);
			assertCondition(
				sim.result !== undefined,
				'result must be defined on finished match',
			);

			const stateAfterEnd = jsonClone(sim.state);
			const turnAfterEnd = jsonClone(sim.turn);
			const moveNames = Object.keys(game.moves) as (keyof TMoves & string)[];
			if (moveNames.length > 0) {
				const postEndOutcome = sim.move(
					players[0],
					moveNames[0],
					...([] as never),
				);
				assertCondition(
					!postEndOutcome.ok && postEndOutcome.code === 'MATCH_FINISHED',
					'moves after finish must return MATCH_FINISHED',
				);
				assertDeepJsonEqual(
					sim.state,
					stateAfterEnd,
					'state remains frozen after finish',
				);
				assertDeepJsonEqual(
					sim.turn,
					turnAfterEnd,
					'turn remains frozen after finish',
				);
			}
		});

		if (runRuntimeSmoke) {
			itFn(
				'completes createBame lobby -> join -> start -> view -> forfeit lifecycle',
				async () => {
					const configCase = configs[0];
					const players = makePlayers(countForConfig(configCase));
					const bame = createBame({ games: [game] });

					const lobby = await bame.lobbies.create({
						userId: players[0],
						game: game.name,
						config: configCase.config,
					});
					for (const p of players.slice(1)) {
						await bame.lobbies.join({ userId: p, lobbyId: lobby.id });
					}
					const started = await bame.lobbies.start({
						userId: players[0],
						lobbyId: lobby.id,
					});
					assertCondition(
						started.status === 'active',
						'started runtime match must be active',
					);
					const viewerView = await bame.matches.get(started.id, players[0]);
					assertCondition(
						viewerView !== null && viewerView.id === started.id,
						'matches.get must return the active match view',
					);
					assertJson(viewerView.state, 'runtime view state');

					const forfeitRes = await bame.matches.forfeit({
						matchId: started.id,
						userId: players[0],
					});
					assertCondition(
						forfeitRes.ok && forfeitRes.view.status === 'finished',
						'runtime forfeit must finish match',
					);
				},
			);
		}

		if (spec.sampleMove) {
			const sampleMove = spec.sampleMove;
			itFn(
				'completes seeded legal-move fuzz walks with valid turns and JSON safety',
				() => {
					for (const configCase of configs) {
						const players = makePlayers(countForConfig(configCase));
						for (const seed of seeds) {
							const sim = simulate(game, {
								players,
								config: configCase.config,
								seed,
							});
							const rng = createGameRandom(`fuzz:${seed}:${configCase.label}`);
							const startedActive = sim.status === 'active';
							let executedMoves = 0;
							for (let step = 0; step < fuzzSteps; step++) {
								if (sim.status === 'finished') break;
								const sampled = sampleMove(sim, rng);
								if (!sampled) break;
								executedMoves += 1;
								const outcome = sim.move(
									sampled.playerId,
									sampled.move,
									...(sampled.args as never),
								);
								assertCondition(
									outcome.ok,
									`sampled move "${sampled.move}" by "${sampled.playerId}" failed at step ${step} (${configCase.label}, ${seed}): ${outcome.ok ? '' : outcome.error}`,
								);
								assertJson(sim.state, `fuzz state step ${step}`);
								assertCondition(
									players.includes(sim.turn.currentPlayerId),
									`currentPlayerId "${sim.turn.currentPlayerId}" must remain a valid player`,
								);
								if (sim.status === 'active') {
									const view = sim.view(sim.turn.currentPlayerId);
									assertJson(view.state, `fuzz view step ${step}`);
								}
							}
							if (fuzzSteps > 0 && startedActive) {
								assertCondition(
									executedMoves > 0,
									`sampleMove returned null without executing any move on active match (${configCase.label}, ${seed})`,
								);
							}
							if (sim.status === 'finished') {
								assertCondition(
									sim.result !== undefined,
									'finished fuzz match must expose result',
								);
							}
						}
					}
				},
			);
		}
	});
}

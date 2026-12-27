import {
	defineGame,
	type invalid,
	isTurnAllowed,
	type MoveContext,
	replayMatch,
	type SetupContext,
	type TurnOptions,
	validateMove,
} from '@bame/core';
import {
	booleanField,
	choiceField,
	createMessageLookup,
	defineSettings,
	isMessageReference,
	numberField,
	setting,
	type Text,
	targetField,
	withCheckpointUndo,
} from '@bame/core/patterns';
import { createTimeline, defineScenario, runScenario } from '@bame/core/replay';
import { checkReplayConsistency, simulate } from '@bame/core/testing';
import { describe, expect, it } from 'vitest';
import {
	buildSettingsPatch,
	canonicalSettingValue,
	composeSandboxPlugins,
	createSandboxGame,
	defineSandboxAction,
	defineSandboxPlugin,
	getFieldInitialValue,
	isPickField,
	isSandboxEditor,
	isSandboxState,
	isSettingValid,
	isSubjectField,
	listSandboxActions,
	listSandboxOptions,
	listSandboxSettings,
	resolveSandboxPick,
	SANDBOX_ERROR_CODES,
	type SandboxContext,
	type SandboxSettingDescriptor,
	sandboxMessages,
	sandboxText,
} from './index.js';
import { sandboxMessagesEs } from './locales/es.js';

interface Territory {
	owner: string;
	armies: number;
}
interface RiskState {
	territories: Record<string, Territory>;
	phase: 'reinforce' | 'attack' | 'fortify';
	pendingAttack: string | null;
	capitals: Record<string, string>;
	bonus: number;
	checkpoint: string | null;
	log: string[];
}
interface RiskConfig {
	capitals?: boolean;
}

const risk = defineGame({
	name: 'risk',
	players: { min: 2, max: 3 },
	setup: ({ players }: SetupContext<RiskConfig>): RiskState => ({
		territories: {
			alaska: { owner: players[0].id, armies: 3 },
			kamchatka: { owner: players[1].id, armies: 3 },
			peru: { owner: players[0].id, armies: 1 },
		},
		phase: 'attack',
		pendingAttack: null,
		capitals: {},
		bonus: 0,
		checkpoint: null,
		log: [],
	}),
	moves: withCheckpointUndo<
		RiskState,
		{
			attack: (
				ctx: MoveContext<RiskState, RiskConfig>,
				from: string,
				to: string,
			) => ReturnType<typeof invalid> | undefined;
			reinforce: (ctx: MoveContext<RiskState, RiskConfig>, to: string) => void;
		},
		RiskConfig
	>(
		{
			attack: (ctx, from, to) => {
				const source = ctx.state.territories[from];
				if (!source || source.owner !== ctx.player.id)
					return ctx.invalid('Not yours');
				const roll = ctx.random.int(1, 6);
				ctx.state.territories[to].armies -= roll > 3 ? 1 : 0;
				ctx.state.log.push(`${from}->${to}:${roll}`);
				return undefined;
			},
			reinforce: (ctx, to) => {
				ctx.state.territories[to].armies += 1;
			},
		},
		{ reversible: ['reinforce'] },
	),
	checkMove: (_view, move) => (move === 'attack' ? 'allowed' : 'unknown'),
	endIf: ({ state }) => {
		const owners = new Set(
			Object.values(state.territories)
				.filter((t) => t.armies > 0)
				.map((t) => t.owner),
		);
		return owners.size === 1 ? { winner: [...owners][0] } : undefined;
	},
	turn: { movesPerTurn: 3 },
});

const setArmies = defineSandboxAction({
	id: 'risk:set-armies',
	label: 'Set armies',
	behavior: 'pick-on-board',
	undo: 'checkpoint',
	fields: {
		territory: { ...targetField('territory'), label: 'Territory' },
		armies: {
			...numberField({ min: 0, max: 99 }),
			default: 10,
			label: 'Armies',
		},
	},
	canPerform: (view, { territory }) =>
		Object.hasOwn(view.state.territories, territory) || {
			code: 'UNKNOWN_TERRITORY',
		},
	execute(ctx: SandboxContext<RiskState>, { territory, armies }) {
		ctx.state.territories[territory].armies = armies;
	},
});

const setPhase = defineSandboxAction({
	id: 'risk:set-phase',
	label: { key: 'sandbox.phase', ns: 'risk' },
	reset: 'phase',
	fields: {
		phase: {
			...choiceField({ options: ['reinforce', 'attack', 'fortify'] }),
			label: 'Phase',
		},
	},
	execute(ctx: SandboxContext<RiskState>, { phase }) {
		ctx.state.phase = phase;
	},
});

const giveCard = defineSandboxAction({
	id: 'risk:give',
	label: 'Give territory',
	fields: {
		territory: { ...targetField('territory'), label: 'Territory' },
		playerId: { ...targetField('player'), optional: true, label: 'Player' },
	},
	execute(ctx: SandboxContext<RiskState>, { territory, playerId }) {
		ctx.state.territories[territory].owner = playerId ?? ctx.player.id;
	},
});

const riskSandbox = defineSandboxPlugin<RiskState, RiskConfig>({
	id: 'risk',
	options: defineSettings({
		freeAttack: setting({
			label: 'Attack out of turn',
			default: false,
			...booleanField(),
		}),
		endless: setting({ label: 'Never end', default: false, ...booleanField() }),
	}),
	actions: [setArmies, setPhase, giveCard],
	beforeEdit(ctx, action) {
		if (action.reset) ctx.state.pendingAttack = null;
	},
	afterEdit(ctx) {
		ctx.state.bonus = Object.values(ctx.state.territories).reduce(
			(sum, t) => sum + t.armies,
			0,
		);
	},
	afterMove(ctx, move) {
		ctx.state.log.push(`after:${move}`);
	},
	allowOutOfTurn: (sandbox, move) =>
		sandbox.options.freeAttack === true && move === 'attack',
	endIf: (ctx, next) =>
		ctx.state.sandbox.options.endless ? undefined : next(),
});

const setCapital = defineSandboxAction({
	id: 'capitals:set',
	label: 'Set capital',
	fields: {
		territory: { ...targetField('territory'), label: 'Territory' },
		playerId: { ...targetField('player'), label: 'Player' },
	},
	available: (view) =>
		view.state.phase === 'reinforce' || { code: 'WRONG_PHASE' },
	execute(ctx: SandboxContext<RiskState>, { territory, playerId }) {
		ctx.state.capitals[playerId] = territory;
	},
});

const capitals = defineSandboxPlugin<RiskState, RiskConfig>({
	id: 'capitals',
	when: ({ config }) => Boolean(config?.capitals),
	options: defineSettings({
		showCapitals: setting({
			label: 'Show capitals',
			default: true,
			...booleanField(),
		}),
	}),
	actions: [setCapital],
	view: {
		after: (view, { state }) => ({
			...view,
			capitalCount: Object.keys(state.capitals).length,
		}),
	},
});

const game = createSandboxGame(
	risk,
	composeSandboxPlugins(riskSandbox, capitals),
);

describe('createSandboxGame', () => {
	it('extends state with a default (rule-preserving) sandbox slice', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		expect(game.name).toBe('risk-sandbox');
		expect(sim.state.sandbox).toEqual({
			paused: false,
			controlled: ['a'],
			editors: 'all',
			audience: 'all',
			stepBudget: 0,
			plugins: ['risk'],
			options: { freeAttack: false, endless: false },
		});
		expect(isSandboxState(sim.state)).toBe(true);
		expect(isSandboxState(sim.view('b').state)).toBe(true);
		expect(game.turn?.movesPerTurn).toBe(3);
	});

	it('applies defaults and validates payloads through sandboxEdit', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		expect(
			sim.move('a', 'sandboxEdit', 'risk:set-armies', { territory: 'alaska' })
				.ok,
		).toBe(true);
		expect(sim.state.territories.alaska.armies).toBe(10);
		expect(sim.state.bonus).toBe(14);
		const before = structuredClone(sim.state);
		expect(
			sim.move('a', 'sandboxEdit', 'risk:set-armies', {
				territory: 'alaska',
				armies: 200,
			}),
		).toMatchObject({ ok: false, code: 'SANDBOX_INVALID_PAYLOAD' });
		expect(
			sim.move('a', 'sandboxEdit', 'risk:set-armies', {
				territory: 'alaska',
				extra: 1,
			}),
		).toMatchObject({ ok: false, code: 'SANDBOX_INVALID_PAYLOAD' });
		expect(
			sim.move('a', 'sandboxEdit', 'risk:set-armies', { territory: 'mars' }),
		).toMatchObject({ ok: false, code: 'UNKNOWN_TERRITORY' });
		expect(sim.move('a', 'sandboxEdit', 'risk:nope', {})).toMatchObject({
			ok: false,
			code: 'SANDBOX_UNKNOWN_ACTION',
		});
		expect(
			sim.move('a', 'sandboxEdit', 'capitals:set', {
				territory: 'peru',
				playerId: 'a',
			}),
		).toMatchObject({
			ok: false,
			code: 'SANDBOX_UNKNOWN_ACTION',
		});
		expect(sim.state).toEqual(before);
	});

	it('targets the caller by default and validates explicit player fields', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		expect(
			sim.move('b', 'sandboxEdit', 'risk:give', { territory: 'peru' }).ok,
		).toBe(true);
		expect(sim.state.territories.peru.owner).toBe('b');
		expect(
			sim.move('a', 'sandboxEdit', 'risk:give', {
				territory: 'peru',
				playerId: 'a',
			}).ok,
		).toBe(true);
		expect(sim.state.territories.peru.owner).toBe('a');
		expect(
			sim.move('a', 'sandboxEdit', 'risk:give', {
				territory: 'peru',
				playerId: 'zz',
			}),
		).toMatchObject({
			code: 'SANDBOX_INVALID_PAYLOAD',
			params: { field: 'playerId' },
		});
	});

	it('treats edits as free moves (movesPerTurn: 3)', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		expect(sim.move('a', 'attack', 'alaska', 'kamchatka').ok).toBe(true);
		for (let i = 0; i < 4; i++)
			expect(
				sim.move('a', 'sandboxEdit', 'risk:set-phase', { phase: 'attack' }).ok,
			).toBe(true);
		expect(sim.turn).toMatchObject({ currentPlayerId: 'a', movesMade: 1 });
		expect(
			sim.move('b', 'sandboxEdit', 'risk:set-phase', { phase: 'fortify' }).ok,
		).toBe(true);
		expect(sim.turn).toMatchObject({ currentPlayerId: 'a', movesMade: 1 });
		sim.move('a', 'attack', 'alaska', 'kamchatka');
		sim.move('a', 'attack', 'alaska', 'kamchatka');
		expect(sim.turn).toMatchObject({ currentPlayerId: 'b', movesMade: 0 });
	});

	it('changes no turn rules by default and relaxes them only via options', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		expect(sim.move('b', 'attack', 'kamchatka', 'alaska')).toMatchObject({
			ok: false,
			code: 'NOT_YOUR_TURN',
		});
		// Clients run the same turn rule before `game.checkMove`.
		const turnAllows = (move: string) =>
			isTurnAllowed(game.turn as TurnOptions, move, {
				state: sim.view('b').state,
				playerId: 'b',
				turn: sim.turn,
			});
		expect(turnAllows('attack')).toBe(false);
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:option', {
				key: 'freeAttack',
				value: true,
			}).ok,
		).toBe(true);
		expect(turnAllows('attack')).toBe(true);
		expect(turnAllows('reinforce')).toBe(false);
		expect(sim.move('b', 'attack', 'kamchatka', 'alaska').ok).toBe(true);
		expect(sim.move('b', 'reinforce', 'kamchatka')).toMatchObject({
			code: 'NOT_YOUR_TURN',
		});
		expect(sim.turn).toMatchObject({ currentPlayerId: 'a', movesMade: 0 });
	});

	it('validates option keys and values', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		for (const payload of [
			{ key: 'paused', value: true },
			{ key: 'showCapitals', value: false },
			{ key: 'freeAttack', value: 'yes' },
		])
			expect(
				sim.move('a', 'sandboxEdit', 'sandbox:option', payload),
			).toMatchObject({
				ok: false,
				code: 'SANDBOX_INVALID_PAYLOAD',
			});
	});

	it('pauses non-controlled seats and steps them one move at a time', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		sim.move('a', 'sandboxEdit', 'sandbox:takeTurn', { playerId: 'b' });
		expect(sim.turn.currentPlayerId).toBe('b');
		expect(sim.state.sandbox.controlled).toEqual(['a', 'b']);
		sim.move('a', 'sandboxEdit', 'sandbox:control', { playerIds: ['a'] });
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:pause', { paused: true }).ok,
		).toBe(true);
		expect(sim.move('b', 'attack', 'kamchatka', 'alaska')).toMatchObject({
			ok: false,
			code: 'SANDBOX_PAUSED',
		});
		expect(
			game.checkMove?.(sim.view('b'), 'attack', ['kamchatka', 'alaska']),
		).toBe('denied');
		const length = sim.match.history.length;
		expect(sim.move('a', 'sandboxEdit', 'sandbox:step', {}).ok).toBe(true);
		expect(sim.state.sandbox.stepBudget).toBe(1);
		expect(
			game.checkMove?.(sim.view('b'), 'attack', ['kamchatka', 'alaska']),
		).toBe('allowed');
		expect(sim.move('b', 'attack', 'kamchatka', 'alaska').ok).toBe(true);
		expect(sim.state.sandbox.stepBudget).toBe(0);
		expect(sim.match.history.length).toBe(length + 2);
		expect(sim.move('b', 'attack', 'kamchatka', 'alaska')).toMatchObject({
			code: 'SANDBOX_PAUSED',
		});
		expect(
			sim.move('b', 'sandboxEdit', 'risk:set-phase', { phase: 'fortify' }).ok,
		).toBe(true);
	});

	it('lets several humans control seats while paused (hot-seat)', () => {
		const sim = simulate(game, { players: ['a', 'b', 'c'] });
		sim.move('a', 'sandboxEdit', 'sandbox:control', { playerIds: ['a', 'b'] });
		sim.move('a', 'sandboxEdit', 'sandbox:pause', { paused: true });
		sim.move('a', 'sandboxEdit', 'sandbox:takeTurn', {
			playerId: 'b',
			exclusive: false,
		});
		expect(sim.state.sandbox.controlled).toEqual(['a', 'b']);
		expect(sim.move('b', 'attack', 'kamchatka', 'alaska').ok).toBe(true);
		sim.move('a', 'sandboxEdit', 'sandbox:takeTurn', {
			playerId: 'c',
			exclusive: true,
		});
		expect(sim.state.sandbox.controlled).toEqual(['c']);
		expect(sim.move('c', 'reinforce', 'peru').ok).toBe(true);
	});

	it('gives the turn without taking control, and allows no controlled seat', () => {
		const sim = simulate(game, { players: ['a', 'b', 'c'] });
		sim.move('a', 'sandboxEdit', 'sandbox:takeTurn', {
			playerId: 'b',
			control: false,
		});
		expect(sim.state.sandbox.controlled).toEqual(['a']);
		expect(sim.turn.currentPlayerId).toBe('b');
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:control', { playerIds: [] }).ok,
		).toBe(true);
		expect(sim.state.sandbox.controlled).toEqual([]);
	});

	it('denies edits to non-editors', () => {
		const hosted = createSandboxGame(risk, riskSandbox, {
			defaults: { editors: ['a'] },
		});
		const sim = simulate(hosted, { players: ['a', 'b'] });
		expect(
			sim.move('b', 'sandboxEdit', 'risk:set-phase', { phase: 'fortify' }),
		).toMatchObject({
			ok: false,
			code: 'SANDBOX_FORBIDDEN',
		});
		expect(
			hosted.checkMove?.(sim.view('b'), 'sandboxEdit', [
				'risk:set-phase',
				{ phase: 'fortify' },
			]),
		).toBe('denied');
		expect(
			listSandboxActions(hosted, sim.view('b')).every(
				(a) => a.available !== true,
			),
		).toBe(true);
		expect(
			sim.move('a', 'sandboxEdit', 'risk:set-phase', { phase: 'fortify' }).ok,
		).toBe(true);
	});

	it('takeTurn ends the current turn and hands it over', () => {
		const sim = simulate(game, { players: ['a', 'b', 'c'] });
		sim.move('a', 'attack', 'alaska', 'kamchatka');
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:takeTurn', { playerId: 'c' }).ok,
		).toBe(true);
		expect(sim.turn).toMatchObject({
			number: 2,
			currentPlayerId: 'c',
			movesMade: 0,
		});
	});

	it('runs hooks with the reset tag and aborts invalid edits without changes', () => {
		const failing = defineSandboxPlugin<RiskState>({
			id: 'failing',
			actions: [
				defineSandboxAction({
					id: 'failing:break',
					label: 'Break',
					reset: 'pieces',
					fields: {},
					execute(ctx: SandboxContext<RiskState>) {
						ctx.state.territories.alaska.armies = 0;
						return ctx.invalid({ code: 'NOPE' });
					},
				}),
			],
		});
		const g = createSandboxGame(
			risk,
			composeSandboxPlugins(riskSandbox, failing),
		);
		const sim = simulate(g, { players: ['a', 'b'] });
		sim.state.pendingAttack = 'x';
		const before = structuredClone(sim.state);
		expect(sim.move('a', 'sandboxEdit', 'failing:break', {})).toMatchObject({
			code: 'NOPE',
		});
		expect(sim.state).toEqual(before);
		expect(
			sim.move('a', 'sandboxEdit', 'risk:set-phase', { phase: 'fortify' }).ok,
		).toBe(true);
		expect(sim.state.pendingAttack).toBeNull();
	});

	it('runs afterMove only for real moves', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		sim.move('a', 'sandboxEdit', 'risk:set-phase', { phase: 'fortify' });
		sim.move('a', 'reinforce', 'peru');
		sim.move('a', 'attack', 'mars', 'peru');
		expect(sim.state.log).toEqual(['after:reinforce']);
	});

	it('captures or clears the undo checkpoint per action policy', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		sim.move('a', 'reinforce', 'peru');
		expect(sim.state.checkpoint).not.toBeNull();
		sim.move('a', 'sandboxEdit', 'risk:set-phase', { phase: 'fortify' });
		expect(sim.state.checkpoint).toBeNull();
		sim.move('a', 'sandboxEdit', 'risk:set-armies', {
			territory: 'peru',
			armies: 50,
		});
		expect(sim.state.checkpoint).not.toBeNull();
		expect(sim.move('a', 'undo').ok).toBe(true);
		expect(sim.state.territories.peru.armies).toBe(2);
	});

	it('does not touch state of games without checkpoint undo', () => {
		const plain = defineGame({
			name: 'plain',
			players: 2,
			setup: () => ({ n: 0 }),
			moves: { inc: (ctx: MoveContext<{ n: number }>) => void ctx.state.n++ },
		});
		const g = createSandboxGame(
			plain,
			defineSandboxPlugin({
				id: 'plain',
				actions: [
					defineSandboxAction({
						id: 'plain:set',
						label: 'Set',
						undo: 'checkpoint',
						fields: { n: { ...numberField(), label: 'N' } },
						execute(ctx: SandboxContext<{ n: number }>, { n }) {
							ctx.state.n = n;
						},
					}),
				],
			}),
		);
		const sim = simulate(g);
		sim.move('p1', 'sandboxEdit', 'plain:set', { n: 5 });
		expect(Object.keys(sim.state).sort()).toEqual(['n', 'sandbox']);
	});

	it('supports endIf normal, custom and never', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		sim.move('a', 'sandboxEdit', 'sandbox:option', {
			key: 'endless',
			value: true,
		});
		sim.move('a', 'sandboxEdit', 'risk:set-armies', {
			territory: 'kamchatka',
			armies: 0,
		});
		sim.move('a', 'reinforce', 'peru');
		expect(sim.status).toBe('active');
		sim.move('a', 'sandboxEdit', 'sandbox:option', {
			key: 'endless',
			value: false,
		});
		expect(sim.status).toBe('finished');

		const never = createSandboxGame(
			risk,
			defineSandboxPlugin({
				id: 'never',
				endIf: 'never',
				actions: [setArmies],
			}),
		);
		const sim2 = simulate(never, { players: ['a', 'b'] });
		sim2.move('a', 'sandboxEdit', 'risk:set-armies', {
			territory: 'kamchatka',
			armies: 0,
		});
		expect(sim2.status).toBe('active');
		const normal = createSandboxGame(
			risk,
			defineSandboxPlugin({ id: 'n', actions: [setArmies] }),
		);
		const sim3 = simulate(normal, { players: ['a', 'b'] });
		sim3.move('a', 'sandboxEdit', 'risk:set-armies', {
			territory: 'kamchatka',
			armies: 0,
		});
		expect(sim3.result).toEqual({ winner: 'a' });
	});

	it('denies configure without an implementation and delegates otherwise', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		expect(sim.move('a', 'sandboxEdit', 'sandbox:configure', {})).toMatchObject(
			{
				ok: false,
				code: 'SANDBOX_UNAVAILABLE',
			},
		);
		const configurable = createSandboxGame(
			risk,
			defineSandboxPlugin<RiskState>({
				id: 'cfg',
				configure: (ctx, patch) => {
					const { bonus } = patch as { bonus?: unknown };
					if (typeof bonus !== 'number')
						return ctx.invalid({ code: 'INVALID_CONFIG' });
					ctx.state.bonus = bonus;
				},
			}),
		);
		const sim2 = simulate(configurable, { players: ['a', 'b'] });
		expect(
			sim2.move('a', 'sandboxEdit', 'sandbox:configure', { bonus: 'x' }),
		).toMatchObject({
			code: 'INVALID_CONFIG',
		});
		expect(
			sim2.move('a', 'sandboxEdit', 'sandbox:configure', { bonus: 7 }).ok,
		).toBe(true);
		expect(sim2.state.bonus).toBe(7);
	});

	it('rejects plugins written for another game at compile time', () => {
		interface OtherState {
			score: number;
		}
		const other = defineSandboxPlugin<OtherState>({ id: 'other' });
		const wrongConfig = defineSandboxPlugin<RiskState, { mode: 'x' }>({
			id: 'wrong-config',
		});
		const matching = defineSandboxPlugin<RiskState, RiskConfig>({
			id: 'matching',
		});
		const loose = defineSandboxPlugin({ id: 'loose' });
		// @ts-expect-error The plugin's hooks expect another state shape.
		expect(() => createSandboxGame(risk, other)).not.toThrow();
		// @ts-expect-error The plugin's hooks expect another config.
		expect(() => createSandboxGame(risk, wrongConfig)).not.toThrow();
		expect(() =>
			// @ts-expect-error Composition keeps the mismatching plugin's state.
			createSandboxGame(risk, composeSandboxPlugins(matching, other)),
		).not.toThrow();
		const ok = createSandboxGame(risk, composeSandboxPlugins(matching, loose));
		const sim = simulate(ok, { players: ['a', 'b'] });
		// Typed end to end: state, sandbox slice and the edit move.
		const armies: number = sim.state.territories.peru.armies;
		const paused: boolean = sim.state.sandbox.paused;
		expect(sim.move('a', 'sandboxEdit', 'sandbox:pause', { paused }).ok).toBe(
			true,
		);
		expect(armies).toBeTypeOf('number');
	});

	it('lets plugins override base moves while enabled', () => {
		const g = createSandboxGame(
			risk,
			composeSandboxPlugins(
				defineSandboxPlugin<RiskState>({
					id: 'double',
					moves: (base) => ({
						reinforce: (ctx, to: string) => {
							base.reinforce(ctx, to);
							return base.reinforce(ctx, to);
						},
					}),
				}),
				defineSandboxPlugin<RiskState, RiskConfig>({
					id: 'triple',
					when: ({ config }) => Boolean(config?.capitals),
					moves: (base) => ({
						reinforce: (ctx, to: string) => {
							ctx.state.territories[to].armies += 100;
							return base.reinforce(ctx, to);
						},
					}),
				}),
			),
		);
		const sim = simulate(g, { players: ['a', 'b'] });
		sim.move('a', 'reinforce', 'peru');
		expect(sim.state.territories.peru.armies).toBe(3);
		const sim2 = simulate(g, {
			players: ['a', 'b'],
			config: { capitals: true },
		});
		sim2.move('a', 'reinforce', 'peru');
		expect(sim2.state.territories.peru.armies).toBe(103);
	});
});

describe('plugins', () => {
	it('gates plugins with when() at setup and honors it in checkMove/listSandboxActions', () => {
		const off = simulate(game, { players: ['a', 'b'] });
		const on = simulate(game, {
			players: ['a', 'b'],
			config: { capitals: true },
		});
		expect(on.state.sandbox.plugins).toEqual(['risk', 'capitals']);
		expect(on.state.sandbox.options.showCapitals).toBe(true);
		expect(off.state.sandbox).not.toHaveProperty('showCapitals');
		const ids = (sim: typeof on | typeof off) =>
			listSandboxActions(game, sim.view('a')).map((a) => a.id);
		expect(ids(off)).not.toContain('capitals:set');
		expect(ids(on)).toContain('capitals:set');
		expect(
			game.checkMove?.(off.view('a'), 'sandboxEdit', ['capitals:set']),
		).toBe('denied');
		expect(on.view('a').state).toMatchObject({ capitalCount: 0 });
		expect(off.view('a').state).not.toHaveProperty('capitalCount');
	});

	it('evaluates available/canPerform against the caller view', () => {
		const sim = simulate(game, {
			players: ['a', 'b'],
			config: { capitals: true },
		});
		const capital = () =>
			listSandboxActions(game, sim.view('a')).find(
				(a) => a.id === 'capitals:set',
			);
		expect(capital()?.available).toEqual({ code: 'WRONG_PHASE' });
		expect(
			game.checkMove?.(sim.view('a'), 'sandboxEdit', ['capitals:set']),
		).toBe('denied');
		expect(
			sim.move('a', 'sandboxEdit', 'capitals:set', {
				territory: 'peru',
				playerId: 'a',
			}),
		).toMatchObject({ code: 'WRONG_PHASE' });
		sim.move('a', 'sandboxEdit', 'risk:set-phase', { phase: 'reinforce' });
		expect(capital()?.available).toBe(true);
		expect(
			game.checkMove?.(sim.view('a'), 'sandboxEdit', ['capitals:set']),
		).toBe('allowed');
		expect(
			validateMove(game, sim.view('a'), 'a', 'sandboxEdit', [
				'capitals:set',
				{ territory: 'peru', playerId: 'b' },
			]).ok,
		).toBe(true);
		expect(
			sim.move('a', 'sandboxEdit', 'capitals:set', {
				territory: 'peru',
				playerId: 'b',
			}).ok,
		).toBe(true);
		expect(sim.state.capitals).toEqual({ b: 'peru' });
	});

	it('describes actions and options as plain data', () => {
		const sim = simulate(game, { players: ['a', 'b'] });
		const actions = listSandboxActions(game, sim.view('a'));
		expect(actions.slice(0, 6).map((a) => a.id)).toEqual([
			'sandbox:pause',
			'sandbox:control',
			'sandbox:takeTurn',
			'sandbox:step',
			'sandbox:option',
			'sandbox:configure',
		]);
		expect(actions.find((a) => a.id === 'risk:set-armies')).toEqual({
			id: 'risk:set-armies',
			plugin: 'risk',
			label: 'Set armies',
			behavior: 'pick-on-board',
			undo: 'checkpoint',
			fields: [
				{
					key: 'territory',
					label: 'Territory',
					type: 'target',
					target: 'territory',
					optional: false,
				},
				{
					key: 'armies',
					label: 'Armies',
					type: 'number',
					min: 0,
					max: 99,
					integer: true,
					step: 1,
					default: 10,
					optional: false,
				},
			],
			available: true,
		});
		expect(JSON.parse(JSON.stringify(actions))).toEqual(actions);
		expect(listSandboxOptions(game, sim.view('a'))).toEqual([
			expect.objectContaining({
				key: 'freeAttack',
				plugin: 'risk',
				type: 'boolean',
				value: false,
			}),
			expect.objectContaining({ key: 'endless', plugin: 'risk', value: false }),
		]);
		expect(() => listSandboxActions(risk, sim.view('a'))).toThrow(
			/Not a sandbox game/,
		);
	});

	it('names built-in actions and sandbox errors through its catalog', () => {
		const lookup = createMessageLookup(sandboxMessages, { locale: 'en' });
		const sim = simulate(game, { players: ['a', 'b'] });
		const builtins = listSandboxActions(game, sim.view('a')).filter((a) =>
			a.id.startsWith('sandbox:'),
		);
		expect(builtins).toHaveLength(6);
		const texts: Text[] = builtins.flatMap((action) => [
			action.label,
			...(action.description ? [action.description] : []),
			...(action.fields ?? []).flatMap((field) => [
				field.label,
				...(field.description ? [field.description] : []),
			]),
		]);
		for (const text of texts) {
			expect(isMessageReference(text)).toBe(true);
			expect(lookup(text)).toEqual(expect.any(String));
		}
		for (const code of Object.values(SANDBOX_ERROR_CODES))
			expect(lookup({ ns: 'errors', key: code })).toEqual(expect.any(String));
		expect(lookup(sandboxText('pause.label'))).toBe('Pause');

		expect(Object.keys(sandboxMessagesEs.es.sandbox).sort()).toEqual(
			Object.keys(sandboxMessages.en.sandbox).sort(),
		);
		expect(Object.keys(sandboxMessagesEs.es.errors).sort()).toEqual(
			Object.keys(sandboxMessages.en.errors).sort(),
		);
		const esLookup = createMessageLookup(sandboxMessagesEs, { locale: 'es' });
		expect(esLookup(sandboxText('pause.label'))).toBe('Pausar');
	});

	it('throws on id and option collisions', () => {
		const dup = defineSandboxPlugin({ id: 'risk' });
		expect(() => composeSandboxPlugins(riskSandbox, dup)).toThrow(
			/Duplicate sandbox plugin id/,
		);
		expect(() =>
			composeSandboxPlugins(
				riskSandbox,
				defineSandboxPlugin({ id: 'x', actions: [setArmies] }),
			),
		).toThrow(/Duplicate sandbox action id/);
		expect(() =>
			composeSandboxPlugins(
				riskSandbox,
				defineSandboxPlugin({
					id: 'y',
					options: defineSettings({
						endless: setting({ label: 'E', default: false, ...booleanField() }),
					}),
				}),
			),
		).toThrow(/another plugin option/);
		expect(() =>
			defineSandboxPlugin({
				id: 'z',
				actions: [
					defineSandboxAction({
						id: 'sandbox:mine',
						label: 'x',
						fields: {},
						execute() {},
					}),
				],
			}),
		).toThrow(/reserved/);
		expect(() =>
			defineSandboxAction({
				id: 'no-namespace',
				label: 'x',
				fields: {},
				execute() {},
			}),
		).toThrow(/namespace/);
	});
});

describe('replay', () => {
	it('reproduces edits via replayMatch and keeps determinism', () => {
		const sim = simulate(game, { players: ['a', 'b'], seed: 'replay' });
		sim.move('a', 'sandboxEdit', 'risk:set-armies', {
			territory: 'alaska',
			armies: 40,
		});
		sim.move('a', 'attack', 'alaska', 'kamchatka');
		sim.move('a', 'sandboxEdit', 'sandbox:pause', { paused: true });
		sim.move('a', 'sandboxEdit', 'sandbox:takeTurn', {
			playerId: 'b',
			exclusive: true,
		});
		sim.move('b', 'attack', 'kamchatka', 'alaska');
		expect(replayMatch(game, sim.match)).toEqual(sim.match);
		expect(checkReplayConsistency(game, sim.match)).toEqual({ ok: true });
		expect(createTimeline(game, sim.match).diff(0, 1)).toEqual(
			expect.arrayContaining([
				{
					path: ['territories', 'alaska', 'armies'],
					op: 'replace',
					before: 3,
					after: 40,
				},
			]),
		);
	});

	it('runs scenarios that use sandboxEdit', () => {
		const lateGame = defineScenario(game, {
			id: 'late-3p',
			label: 'Late game',
			players: ['p1', 'p2', 'p3'],
			script: [
				[
					'p1',
					'sandboxEdit',
					'risk:set-armies',
					{ territory: 'alaska', armies: 40 },
				],
				['p1', 'attack', 'alaska', 'kamchatka'],
			],
		});
		const m = runScenario(lateGame, { seed: 'bug-142' });
		expect(m.state.territories.alaska.armies).toBe(40);
		expect(m.history).toHaveLength(2);
		expect(m.turn.movesMade).toBe(1);
	});
});

describe('live settings', () => {
	it('lists live settings from plugins and rejects settings without configure', () => {
		expect(() =>
			defineSandboxPlugin({
				id: 'missing-configure',
				settings: () => [],
			}),
		).toThrow(/without configure/);

		interface ConfigState {
			limit: number;
			rates: Record<string, number>;
		}
		const configBase = defineGame({
			name: 'config-test',
			players: { min: 1, max: 2 },
			setup: (): ConfigState => ({ limit: 7, rates: { wood: 4 } }),
			moves: {},
		});
		const configGame = createSandboxGame(
			configBase,
			defineSandboxPlugin<ConfigState>({
				id: 'cfg',
				configure(ctx, patch) {
					const p = patch as Partial<ConfigState>;
					if (p.limit !== undefined) ctx.state.limit = p.limit;
					if (p.rates) Object.assign(ctx.state.rates, p.rates);
				},
				settings(view) {
					return [
						{
							key: 'limit',
							path: ['limit'],
							group: 'General',
							label: 'Hand limit',
							...numberField({ min: 1 }),
							value: view.state.limit,
						},
						{
							key: 'rates:wood',
							path: ['rates', 'wood'],
							group: 'Economy',
							subgroup: 'Wood',
							label: 'Bank rate',
							...numberField({ min: 1 }),
							value: view.state.rates.wood,
						},
					];
				},
			}),
		);
		const sim = simulate(configGame, { players: ['a'] });
		const described = listSandboxSettings(configGame, sim.view('a'));
		expect(described).toEqual([
			expect.objectContaining({
				key: 'limit',
				plugin: 'cfg',
				path: ['limit'],
				group: 'General',
				value: 7,
			}),
			expect.objectContaining({
				key: 'rates:wood',
				plugin: 'cfg',
				subgroup: 'Wood',
				value: 4,
			}),
		]);
		expect(JSON.parse(JSON.stringify(described))).toEqual(described);
		sim.move('a', 'sandboxEdit', 'sandbox:configure', { limit: 9 });
		expect(sim.state.limit).toBe(9);
	});
});

describe('audience enforcement, option checkpoint undo, and shared helpers', () => {
	interface AudState {
		value: number;
		checkpoint: string | null;
	}
	const audBase = defineGame({
		name: 'aud',
		players: { min: 1, max: 2 },
		setup: (): AudState => ({ value: 0, checkpoint: null }),
		moves: withCheckpointUndo<
			AudState,
			{
				bump: (ctx: MoveContext<AudState>) => void;
			}
		>(
			{
				bump: ({ state }) => {
					state.value += 1;
				},
			},
			{ reversible: ['bump'] },
		),
	});

	const audPlugin = defineSandboxPlugin<AudState>({
		id: 'aud',
		options: defineSettings({
			creativeOpt: setting({
				label: 'Creative opt',
				default: false,
				meta: { audience: ['creative'] },
				...booleanField(),
			}),
			debugOpt: setting({
				label: 'Debug opt',
				default: false,
				meta: { audience: ['debug'] },
				...booleanField(),
			}),
			untaggedOpt: setting({
				label: 'Untagged opt',
				default: false,
				...booleanField(),
			}),
		}),
		actions: [
			defineSandboxAction({
				id: 'aud:creative',
				label: 'Creative act',
				audience: ['creative'],
				fields: {
					playerId: {
						...targetField('player'),
						optional: true,
						subject: true,
						label: 'Player',
					},
					target: {
						...targetField('piece'),
						optional: true,
						label: 'Piece',
					},
				},
				execute(ctx) {
					ctx.state.value += 10;
				},
			}),
			defineSandboxAction({
				id: 'aud:debug',
				label: 'Debug act',
				audience: ['debug'],
				fields: {},
				execute(ctx) {
					ctx.state.value += 100;
				},
			}),
			defineSandboxAction({
				id: 'aud:untagged',
				label: 'Untagged act',
				fields: {},
				execute(ctx) {
					ctx.state.value += 1000;
				},
			}),
		],
		configure(ctx, patch) {
			const v = (patch as { value?: number }).value;
			if (typeof v === 'number') ctx.state.value = v;
		},
	});

	const creativeAudGame = createSandboxGame(audBase, audPlugin, {
		name: 'creative',
		defaults: { audience: ['creative'] },
		builtinAudience: { 'sandbox:configure': ['creative'] },
		checkpoint: { key: 'checkpoint' },
	});

	it('enforces audience on plugin actions, built-ins, and sandbox:option keys', () => {
		const sim = simulate(creativeAudGame, { players: ['a', 'b'] });
		expect(isSandboxEditor(sim.state.sandbox, 'a')).toBe(true);
		expect(isSandboxEditor({ ...sim.state.sandbox, editors: ['b'] }, 'a')).toBe(
			false,
		);
		expect(sim.move('a', 'sandboxEdit', 'aud:creative', {}).ok).toBe(true);
		expect(sim.move('a', 'sandboxEdit', 'aud:debug', {})).toMatchObject({
			ok: false,
			code: SANDBOX_ERROR_CODES.forbidden,
		});
		expect(sim.move('a', 'sandboxEdit', 'aud:untagged', {})).toMatchObject({
			ok: false,
			code: SANDBOX_ERROR_CODES.forbidden,
		});
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:pause', { paused: true }),
		).toMatchObject({ ok: false, code: SANDBOX_ERROR_CODES.forbidden });
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:control', { playerIds: ['a'] }),
		).toMatchObject({ ok: false, code: SANDBOX_ERROR_CODES.forbidden });
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:takeTurn', { playerId: 'b' }),
		).toMatchObject({ ok: false, code: SANDBOX_ERROR_CODES.forbidden });
		expect(sim.move('a', 'sandboxEdit', 'sandbox:step', {})).toMatchObject({
			ok: false,
			code: SANDBOX_ERROR_CODES.forbidden,
		});
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:configure', { value: 7 }).ok,
		).toBe(true);
		expect(sim.state.value).toBe(7);
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:option', {
				key: 'creativeOpt',
				value: true,
			}).ok,
		).toBe(true);
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:option', {
				key: 'debugOpt',
				value: true,
			}),
		).toMatchObject({ ok: false, code: SANDBOX_ERROR_CODES.forbidden });
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:option', {
				key: 'untaggedOpt',
				value: true,
			}),
		).toMatchObject({ ok: false, code: SANDBOX_ERROR_CODES.forbidden });

		const view = sim.view('a');
		expect(listSandboxActions(creativeAudGame, view).map((a) => a.id)).toEqual(
			expect.arrayContaining([
				'sandbox:option',
				'sandbox:configure',
				'aud:creative',
			]),
		);
		expect(
			listSandboxActions(creativeAudGame, view).map((a) => a.id),
		).not.toContain('aud:debug');
		expect(
			listSandboxActions(creativeAudGame, view).map((a) => a.id),
		).not.toContain('sandbox:pause');
		expect(listSandboxOptions(creativeAudGame, view).map((o) => o.key)).toEqual(
			['creativeOpt'],
		);
		expect(
			listSandboxOptions(creativeAudGame, view, { audience: 'debug' }),
		).toEqual([]);
	});

	it('captures an undo checkpoint when toggling sandbox:option', () => {
		const sim = simulate(creativeAudGame, { players: ['a'] });
		expect(
			sim.move('a', 'sandboxEdit', 'sandbox:option', {
				key: 'creativeOpt',
				value: true,
			}).ok,
		).toBe(true);
		expect(sim.state.sandbox.options.creativeOpt).toBe(true);
		expect(sim.state.checkpoint).not.toBeNull();
		expect(sim.move('a', 'undo').ok).toBe(true);
		expect(sim.state.sandbox.options.creativeOpt).toBe(false);
	});

	it('exports shared field, pick, and live settings patch helpers', () => {
		const sim = simulate(creativeAudGame, { players: ['a', 'b'] });
		const view = sim.view('a');
		const action = listSandboxActions(creativeAudGame, view).find(
			(a) => a.id === 'aud:creative',
		)!;
		const [playerField, pieceField] = action.fields!;
		expect(isSubjectField(playerField)).toBe(true);
		expect(isPickField(pieceField)).toBe(true);
		expect(getFieldInitialValue({ ...playerField, optional: false }, 'b')).toBe(
			'b',
		);

		let picked: unknown;
		let ended = false;
		const pick = resolveSandboxPick({
			game: creativeAudGame,
			view,
			activeTool: 'aud:creative',
			audience: 'creative',
			edit: (_id, payload) => {
				picked = payload;
			},
			endPick: () => {
				ended = true;
			},
		});
		expect(pick?.target).toBe('piece');
		pick?.onPick('p-1');
		expect(picked).toEqual({ target: 'p-1' });
		expect(ended).toBe(true);

		const countsSetting: SandboxSettingDescriptor = {
			plugin: 'aud',
			key: 'cost',
			path: ['nested', 'cost'],
			label: 'Cost',
			type: 'counts',
			optional: false,
			min: 0,
			value: { wood: 1 },
		};
		const unsafeSetting: SandboxSettingDescriptor = {
			plugin: 'aud',
			key: 'bad',
			path: ['__proto__', 'polluted'],
			label: 'Bad',
			type: 'number',
			optional: false,
			value: 1,
		};
		expect(canonicalSettingValue(countsSetting, { b: 2, a: 0, c: 1 })).toEqual({
			b: 2,
			c: 1,
		});
		expect(isSettingValid(countsSetting, { wood: 2 })).toBe(true);
		expect(isSettingValid(countsSetting, { wood: -1 })).toBe(false);
		const patch = buildSettingsPatch([countsSetting, unsafeSetting], (item) =>
			item.key === 'cost' ? { wood: 2, brick: 0 } : 99,
		);
		expect(patch).toEqual({ nested: { cost: { wood: 2 } } });
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});
});

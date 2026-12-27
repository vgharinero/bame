import { createBame, defineGame } from '@bame/core';
import { booleanField, defineSettings, setting } from '@bame/core/patterns';
import {
	createSandboxGame,
	defineSandboxAction,
	defineSandboxPlugin,
	SANDBOX_ERROR_CODES,
} from '@bame/sandbox';
import { describe, expect, it } from 'vitest';

const base = defineGame<
	{ count: number },
	{ inc: (ctx: { state: { count: number } }) => void },
	{ editors?: 'host' | 'all' } | undefined
>({
	name: 'coop-table',
	players: { min: 1, max: 2 },
	setup: () => ({ count: 0 }),
	moves: {
		inc: ({ state }) => {
			state.count += 1;
		},
	},
});

const game = createSandboxGame(
	base,
	defineSandboxPlugin<
		{ count: number },
		{ editors?: 'host' | 'all' } | undefined
	>({
		id: 'coop',
		options: defineSettings({
			free: setting({
				label: 'Free',
				default: false,
				meta: { audience: ['creative'] },
				...booleanField(),
			}),
			debug: setting({
				label: 'Debug',
				default: false,
				meta: { audience: ['debug'] },
				...booleanField(),
			}),
		}),
		setup: ({ players, config }, state) => {
			state.sandbox.editors =
				config?.editors === 'host' ? [players[0].id] : 'all';
		},
		actions: [
			defineSandboxAction({
				id: 'coop:bump',
				label: 'Bump',
				audience: ['creative'],
				fields: {},
				execute: ({ state }) => {
					state.count += 5;
				},
			}),
			defineSandboxAction({
				id: 'coop:debug-bump',
				label: 'Debug bump',
				audience: ['debug'],
				fields: {},
				execute: ({ state }) => {
					state.count += 50;
				},
			}),
		],
	}),
	{
		name: 'creative',
		defaults: { audience: ['creative'] },
		builtinAudience: { 'sandbox:configure': ['creative'] },
	},
);

describe('creative audience and lobby updateConfig integration', () => {
	it('applies updated lobby editor permissions and enforces audience over runtime moves', async () => {
		const bame = createBame({ games: [game] });
		const lobby = await bame.lobbies.create({
			userId: 'host',
			game: game.name,
			config: { editors: 'host' },
		});
		await bame.lobbies.join({ userId: 'guest', lobbyId: lobby.id });
		const updated = await bame.lobbies.updateConfig({
			userId: 'host',
			lobbyId: lobby.id,
			config: { editors: 'all' },
		});
		expect(updated.config).toEqual({ editors: 'all' });

		const match = await bame.lobbies.start({
			userId: 'host',
			lobbyId: lobby.id,
		});
		expect(
			await bame.matches.move({
				matchId: match.id,
				userId: 'guest',
				move: 'sandboxEdit',
				args: ['coop:bump', {}],
			}),
		).toMatchObject({ ok: true });
		expect(
			await bame.matches.move({
				matchId: match.id,
				userId: 'host',
				move: 'sandboxEdit',
				args: ['coop:debug-bump', {}],
			}),
		).toMatchObject({ ok: false, code: SANDBOX_ERROR_CODES.forbidden });
		expect(
			await bame.matches.move({
				matchId: match.id,
				userId: 'host',
				move: 'sandboxEdit',
				args: ['sandbox:option', { key: 'debug', value: true }],
			}),
		).toMatchObject({ ok: false, code: SANDBOX_ERROR_CODES.forbidden });
	});
});

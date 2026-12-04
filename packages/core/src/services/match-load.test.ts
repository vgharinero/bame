import { describe, expect, it } from 'vitest';
import { applyMove, BameError, createMatch, defineGame } from '../engine';
import { forkMatch } from '../replay';
import { createBame } from './create-bame';

const game = defineGame({
	name: 'load-counter',
	players: 2,
	setup: () => ({ count: 0 }),
	moves: {
		add: (ctx, n: number) => {
			ctx.state.count += n;
			return ctx.endTurn();
		},
	},
});

async function started(allowMatchLoad = true) {
	const bame = createBame({ games: [game], allowMatchLoad });
	const lobby = await bame.lobbies.create({ userId: 'a', game: game.name });
	await bame.lobbies.join({ userId: 'b', lobbyId: lobby.id });
	const match = await bame.lobbies.start({ userId: 'a', lobbyId: lobby.id });
	return { bame, matchId: match.id };
}

describe('matches.load / matches.getFull', () => {
	it('are disabled unless allowMatchLoad is set', async () => {
		const { bame, matchId } = await started(false);
		await expect(bame.matches.getFull(matchId)).rejects.toMatchObject({
			code: 'MATCH_LOAD_DISABLED',
		});
		const match = createMatch(game, { players: ['a', 'b'], seed: 's' });
		const error = await bame.matches.load(match).catch((e) => e);
		expect(error).toBeInstanceOf(BameError);
		expect(error.code).toBe('MATCH_LOAD_DISABLED');
	});

	it('getFull returns the stored match with seed and history (a copy)', async () => {
		const { bame, matchId } = await started();
		await bame.matches.move({ userId: 'a', matchId, move: 'add', args: [2] });
		const full = await bame.matches.getFull(matchId);
		expect(full?.history).toHaveLength(1);
		expect(typeof full?.seed).toBe('string');
		if (full) full.history.length = 0;
		expect((await bame.matches.getFull(matchId))?.history).toHaveLength(1);
		expect(await bame.matches.getFull('missing')).toBeNull();
	});

	it('overwrites a match, bumps its version and publishes views to subscribers', async () => {
		const { bame, matchId } = await started();
		await bame.matches.move({ userId: 'a', matchId, move: 'add', args: [2] });
		await bame.matches.move({ userId: 'b', matchId, move: 'add', args: [3] });
		const full = await bame.matches.getFull(matchId);
		if (!full) throw new Error('missing');
		const seen: { version: number; count: number }[] = [];
		bame.matches.subscribe<{ count: number }>(matchId, 'b', (view, version) => {
			seen.push({ version, count: view.state.count });
		});
		// A fork at step 1 has a lower natural version than the stored match.
		const fork = { ...forkMatch(game, full, 1), version: 2 };
		await bame.matches.load(fork);
		const stored = await bame.matches.getFull(matchId);
		expect(stored?.history).toHaveLength(1);
		expect(stored?.state).toEqual({ count: 2 });
		expect(stored?.version).toBe(full.version + 1);
		expect(seen).toEqual([{ version: full.version + 1, count: 2 }]);
		const view = await bame.matches.get(matchId, 'b');
		expect(view?.version).toBe(full.version + 1);
		// Play continues from the loaded state.
		expect(
			await bame.matches.move({ userId: 'b', matchId, move: 'add', args: [1] }),
		).toMatchObject({ ok: true });
	});

	it('stores a longer history (higher natural version) as the next version', async () => {
		const { bame, matchId } = await started();
		const full = await bame.matches.getFull(matchId);
		if (!full) throw new Error('missing');
		// e.g. a scenario: many scripted moves into a fresh match.
		let longer = createMatch(game, {
			id: matchId,
			players: ['a', 'b'],
			seed: 's',
		});
		for (const [player, n] of [
			['a', 1],
			['b', 2],
			['a', 3],
		] as const) {
			const outcome = applyMove(game, longer, player, 'add', [n]);
			if (!outcome.ok) throw new Error(outcome.error);
			longer = outcome.match;
		}
		expect(longer.version).toBeGreaterThan(full.version + 1);
		await bame.matches.load(longer);
		const stored = await bame.matches.getFull(matchId);
		expect(stored?.version).toBe(full.version + 1);
		expect(stored?.state).toEqual({ count: 6 });
	});

	it('creates matches that do not exist yet', async () => {
		const bame = createBame({ games: [game], allowMatchLoad: true });
		const match = createMatch(game, {
			id: 'new',
			players: ['a', 'b'],
			seed: 's',
		});
		await bame.matches.load(match);
		expect((await bame.matches.get('new', 'a'))?.state).toEqual({ count: 0 });
	});

	it('validates like restoreMatch', async () => {
		const bame = createBame({ games: [game], allowMatchLoad: true });
		const match = createMatch(game, { players: ['a', 'b'], seed: 's' });
		await expect(
			bame.matches.load({ ...match, players: [match.players[0]] }),
		).rejects.toThrow(/requires between/);
		await expect(
			bame.matches.load({ ...match, game: 'unknown' }),
		).rejects.toThrow(/Unknown game/);
		await expect(bame.matches.load({ ...match, rngState: -1 })).rejects.toThrow(
			/rngState/,
		);
	});
});

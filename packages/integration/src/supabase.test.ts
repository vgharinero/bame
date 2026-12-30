import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
	createBame,
	createMatch,
	defineGame,
	type EndIfContext,
	invalid,
	type Match,
	type MoveContext,
	startLobbyMatch,
	type ViewContext,
} from '@bame/core';
import {
	checkReplayConsistency,
	defineStorageContract,
} from '@bame/core/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
	type SupabaseClientLike,
	supabaseStorage,
} from '../../storage/supabase/src/index';
import { startSupabase } from './supabase-containers';

/**
 * Runs the Supabase adapter and its README's SQL on real Postgres and PostgREST
 * containers, when `BAME_CLIENTS_FROM` names a folder in which
 * `@supabase/supabase-js` is installed. Needs Docker; see
 * `packages/integration/README.md`.
 */
const clientsFrom = process.env.BAME_CLIENTS_FROM;

const readme = fs.readFileSync(
	new URL('../../storage/supabase/README.md', import.meta.url),
	'utf8',
);
const README_SQL = readme.match(/```sql\n([\s\S]*?)```/)?.[1] ?? '';

/** The tables as projects created them before the README's SQL had more. */
const OLD_SQL = `
	create table public.lobbies (
		id text primary key,
		version integer not null default 1,
		data jsonb not null,
		updated_at timestamptz not null default now()
	);
	create table public.matches (like public.lobbies including all);
	create table public.profiles (like public.lobbies including all);
	notify pgrst, 'reload schema';
`;

interface State {
	taps: string[];
	takenBy: string | null;
	secret: string;
	over: boolean;
}
const snap = defineGame({
	name: 'snap',
	players: { min: 2, max: 8 },
	turn: { raceMoves: ['tap', 'grab'] },
	setup: (): State => ({
		taps: [],
		takenBy: null,
		secret: 'the-hidden-card',
		over: false,
	}),
	moves: {
		tap: ({ state, player }: MoveContext<State>) => {
			state.taps.push(player.id);
		},
		grab: ({ state, player }: MoveContext<State>) => {
			if (state.takenBy) return invalid('Taken');
			state.takenBy = player.id;
		},
		pass: () => {},
		finish: ({ state }: MoveContext<State>) => {
			state.over = true;
		},
	},
	turnTimeout: {
		ms: ({ turn }) => (turn.number === 1 ? 1500 : 60_000),
		action: () => ({ move: 'pass' }),
	},
	endIf: ({ state, player }: EndIfContext<State>) =>
		state.over ? { winner: player.id } : undefined,
	view: ({ state: { secret: _, ...rest } }: ViewContext<State>) => rest,
});

const players = Array.from({ length: 8 }, (_, i) => `p${i}`);

describe.skipIf(!clientsFrom)('Supabase', () => {
	let project: Awaited<ReturnType<typeof startSupabase>>;
	// biome-ignore lint/suspicious/noExplicitAny: installed elsewhere, or not at all
	let connect: (key: string, fetch?: typeof globalThis.fetch) => any;
	const storage = () =>
		supabaseStorage(connect(project.serviceKey) as SupabaseClientLike);

	beforeAll(async () => {
		const { createClient } = createRequire(
			path.resolve(clientsFrom as string, 'package.json'),
		)('@supabase/supabase-js');
		project = await startSupabase();
		connect = (key, fetch) =>
			createClient(project.url, key, {
				auth: { persistSession: false, autoRefreshToken: false },
				global: { fetch },
			});
	}, 120_000);
	afterAll(() => project?.stop());

	it('works on tables without the current SQL, and upgrades them', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		project.sql(OLD_SQL);
		await project.answers('matches', 200);
		const old = storage();
		const match = createMatch(snap, { id: 'old', players: ['a', 'b'] });
		for (const id of ['old', 'old-2'])
			await old.commit([
				{ type: 'create', collection: 'matches', doc: { ...match, id } },
				{ type: 'create', collection: 'lobbies', doc: { id, version: 1 } },
			]);
		for (let i = 0; i < 2; i++)
			expect(await old.findMatches({ waitingForUserId: 'a' })).toHaveLength(2);
		expect(warn).toHaveBeenCalledTimes(2);

		project.sql(README_SQL);
		project.sql(README_SQL);
		await project.answers('matches?select=match_users', 200);
		await project.answers('rpc/bame_commit?operations=[]', 204);
		warn.mockClear();
		const upgraded = storage();
		expect(await upgraded.findMatches({ waitingForUserId: 'a' })).toHaveLength(
			2,
		);
		await upgraded.commit(
			['old', 'old-2'].flatMap((id) =>
				(['matches', 'lobbies'] as const).map((collection) => ({
					type: 'delete' as const,
					collection,
					id,
					expectedVersion: 1,
				})),
			),
		);
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	defineStorageContract({ name: 'supabase', storage });

	it('keeps the tables and the commit function from everyone but the server', async () => {
		await storage().create(
			'matches',
			createMatch(snap, { id: 'private', players: ['a', 'b'] }),
		);
		for (const key of [project.anonKey, project.userKey]) {
			const client = connect(key);
			for (const table of ['lobbies', 'matches', 'profiles']) {
				expect((await client.from(table).select('id')).data).toEqual([]);
				const row = { id: 'intruder', version: 1, data: {} };
				expect((await client.from(table).insert(row)).error?.code).toBe(
					'42501',
				);
			}
			const operations = [
				{
					type: 'delete',
					collection: 'matches',
					id: 'private',
					expectedVersion: 1,
				},
			];
			expect(
				(await client.rpc('bame_commit', { operations })).error?.code,
			).toBe('42501');
		}
		await storage().delete('matches', 'private');
	});

	it('commits overlapping batches in any order without deadlocks or half-done writes', async () => {
		const ids = ['a', 'b', 'c', 'd', 'e'];
		const db = storage();
		await db.commit(
			ids.map((id) => ({
				type: 'create',
				collection: 'profiles',
				doc: { id, version: 1 },
			})),
		);
		for (let version = 1; version <= 10; version++) {
			const batch = (order: string[]) =>
				db.commit(
					order.map((id) => ({
						type: 'update',
						collection: 'profiles',
						doc: { id, version: version + 1, writer: order[0] },
						expectedVersion: version,
					})),
				);
			const results = await Promise.allSettled([
				batch(ids),
				batch([...ids].reverse()),
				batch(['c', 'e', 'a', 'd', 'b']),
			]);
			expect(
				results
					.map((r) =>
						r.status === 'fulfilled' ? 'ok' : (r.reason as Error).name,
					)
					.sort(),
			).toEqual(['VersionConflictError', 'VersionConflictError', 'ok']);
			const writers = (await db.find<{ writer: string }>('profiles')).map(
				({ writer }) => writer,
			);
			expect(new Set(writers).size).toBe(1);
		}
		for (const id of ids) await db.delete('profiles', id);
	});

	it('finds matches with awkward IDs among thousands, through the indexes', async () => {
		const db = storage();
		const base = createMatch(snap, { id: 'x', players: ['a', 'b'] });
		const awkward = [
			...[
				'q"uote',
				'com,ma',
				'par(en)s',
				'back\\slash',
				'üñí🎲',
				'100%',
				'st*r',
			],
			...['a.b:c', '{x}', "it's", ' space ', 'null', '&=?#+', '%2C', '\\', '"'],
		];
		const seat = (id: string, index: number) => ({ id, index });
		const docs = [
			...Array.from({ length: 3000 }, (_, i) => ({
				...base,
				id: `m${i}`,
				players: [seat(`u${i % 300}`, 0), seat(`v${i % 300}`, 1)],
				turn: { ...base.turn, currentPlayerId: `u${i % 300}` },
				updatedAt: 10_000 + i,
				deadline: 10_000 + i,
			})),
			...awkward.map((id) => ({
				...base,
				id,
				players: [seat(id, 0), seat('awkward', 1)],
				turn: { ...base.turn, currentPlayerId: id },
				updatedAt: 1,
				deadline: 1,
			})),
		] as Match[];
		await db.commit(
			docs.map((doc) => ({ type: 'create', collection: 'matches', doc })),
		);
		const ids = (found: { id: string }[]) => found.map(({ id }) => id).sort();

		for (const query of [{ userId: 'awkward' }, { dueBy: 1 }]) {
			const found: Match[] = [];
			for (;;) {
				const last = found.at(-1);
				const page = await db.findMatches<Match>({
					...query,
					limit: 3,
					after: last && { at: 1, id: last.id },
				});
				found.push(...page);
				if (page.length < 3) break;
			}
			expect(ids(found)).toEqual([...awkward].sort());
		}
		for (const id of awkward) {
			expect(ids(await db.findMatches({ waitingForUserId: id }))).toEqual([id]);
			expect(await db.get('matches', id)).toMatchObject({ id });
			await db.delete('matches', id);
			expect(await db.get('matches', id)).toBeNull();
		}
		expect(await db.find('matches')).toHaveLength(3000);
		expect(await db.findMatches({ status: 'active' })).toHaveLength(3000);

		project.sql('analyze public.matches');
		for (const query of [
			{ limit: 20 },
			{ limit: 20, after: { at: 11_000, id: 'm1000' } },
			{ status: 'active', limit: 20 },
			{ userId: 'u7', status: 'active', limit: 20 },
			{ waitingForUserId: 'u7', game: snap.name },
			{ dueBy: 10_050, limit: 50 },
		] as const) {
			let plan = '';
			const explaining = connect(project.serviceKey, async (url, init) => {
				const headers = new Headers(init?.headers);
				headers.set('accept', 'application/vnd.pgrst.plan');
				plan = await (await fetch(url, { headers })).text();
				return fetch(url, init);
			});
			await supabaseStorage(explaining).findMatches(query);
			expect(plan, JSON.stringify(query)).toMatch(/Index Scan/);
			expect(plan, JSON.stringify(query)).not.toMatch(/Seq Scan/);
		}
		project.sql('truncate public.matches');
	}, 30_000);

	it('plays a whole game: lobby, simultaneous moves, a deadline, a handover and the result', async () => {
		const bame = createBame({
			games: [snap],
			storage: storage(),
			allowMatchLoad: true,
		});
		const { id: matchId } = await startLobbyMatch(bame.lobbies, {
			game: snap.name,
			players,
			config: undefined,
		});
		expect(await bame.lobbies.list(snap.name)).toEqual([]);
		const move = (userId: string, name: 'tap' | 'grab' | 'finish') =>
			bame.matches.move({ matchId, userId, move: name, args: [] });

		const started = performance.now();
		const taps = await Promise.all(
			players.map(async (id) => {
				const result = await move(id, 'tap');
				return { ok: result.ok, ms: performance.now() - started };
			}),
		);
		expect(taps.every(({ ok }) => ok)).toBe(true);
		console.info(
			`Slowest of 8 simultaneous moves: ${Math.round(Math.max(...taps.map(({ ms }) => ms)))} ms`,
		);
		const grabs = await Promise.all(players.map((id) => move(id, 'grab')));
		expect(grabs.filter(({ ok }) => ok)).toHaveLength(1);

		const full = async () =>
			(await bame.matches.getFull(matchId)) as Match<State>;
		const before = await full();
		expect([...before.state.taps].sort()).toEqual(players);
		await vi.waitFor(
			async () => expect(await bame.matches.expireDue()).toBe(1),
			{ timeout: 5000, interval: 100 },
		);
		expect((await full()).turn.number).toBe(before.turn.number + 1);

		await bame.matches.assignSeat({ matchId, playerId: 'p7', userId: 'carol' });
		expect(await bame.matches.list({ userId: 'p7' })).toEqual([]);
		expect(await bame.matches.list({ userId: 'carol' })).toHaveLength(1);

		const { turn } = await full();
		expect(await move(turn.currentPlayerId, 'finish')).toMatchObject({
			ok: true,
		});
		expect(
			await bame.matches.list({ userId: 'carol', status: 'finished' }),
		).toHaveLength(1);
		expect(await bame.matches.expireDue()).toBe(0);
		const { result } = await full();
		expect(result?.winner).toBe(turn.currentPlayerId);
		expect((await bame.profiles.get(turn.currentPlayerId))?.stats.wins).toBe(1);
		expect((await bame.profiles.get('carol'))?.stats.losses).toBe(1);
		expect(await bame.profiles.get('p7')).toBeNull();
		expect(checkReplayConsistency(snap, (await full()) as never)).toMatchObject(
			{
				ok: true,
			},
		);
	}, 30_000);
});

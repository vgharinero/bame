// @vitest-environment happy-dom
import { createBame, defineGame, type MatchView } from '@bame/core';
import { targetField } from '@bame/core/patterns';
import {
	createSandboxGame,
	defineSandboxAction,
	defineSandboxPlugin,
} from '@bame/sandbox';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runtimeHistory } from './history.js';
import {
	type DevtoolsBinding,
	type UseDevtoolsOptions,
	useDevtools,
} from './react.js';
import { createDevtoolsStore } from './store.js';

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const game = createSandboxGame(
	defineGame({
		name: 'marks',
		players: 2,
		setup: () => ({ marks: ['m1'] }),
		moves: {},
	}),
	defineSandboxPlugin<{ marks: string[] }>({
		id: 'marks',
		actions: [
			defineSandboxAction({
				id: 'marks:erase',
				label: 'Erase',
				fields: { mark: { ...targetField('mark'), label: 'Mark' } },
				execute(ctx, { mark }) {
					const state = ctx.state as { marks: string[] };
					state.marks = state.marks.filter((m) => m !== mark);
				},
			}),
		],
	}),
);

let root: Root | null = null;
let container: HTMLElement;
afterEach(() => {
	act(() => root?.unmount());
	root = null;
	container?.remove();
});

async function setup(extra: Partial<UseDevtoolsOptions> = {}, enabled = true) {
	const bame = createBame({ games: [game], allowMatchLoad: true });
	const lobby = await bame.lobbies.create({ userId: 'a', game: game.name });
	await bame.lobbies.join({ userId: 'b', lobbyId: lobby.id });
	const { id } = await bame.lobbies.start({ userId: 'a', lobbyId: lobby.id });
	const view = (await bame.matches.get(id, 'a')) as MatchView<unknown>;
	const store = createDevtoolsStore();
	const edit = vi.fn(async () => ({ ok: true }));
	const binding: { current: DevtoolsBinding | null } = { current: null };
	let options = extra;
	function Probe(): ReactNode {
		const dev = useDevtools(
			enabled && {
				store,
				load: () => import('./element/index.js'),
				view,
				viewer: ['a', vi.fn()],
				sandbox: { game, edit },
				history: runtimeHistory(game, bame.matches, id),
				...options,
			},
		);
		binding.current = dev;
		return dev.mount;
	}
	container = document.createElement('div');
	document.body.append(container);
	root = createRoot(container);
	await act(async () => root?.render(createElement(Probe)));
	// The element module loads through a dynamic import.
	for (
		let i = 0;
		i < 100 && enabled && !document.querySelector('bame-devtools');
		i++
	)
		await act(async () => {
			await new Promise((r) => setTimeout(r, 20));
		});
	const update = async (next: Partial<UseDevtoolsOptions>) => {
		options = next;
		await act(async () => root?.render(createElement(Probe)));
	};
	return { store, edit, binding, update };
}

describe('useDevtools', () => {
	it('mounts the element lazily and exposes busy, pick and preview', async () => {
		const { store, edit, binding } = await setup();
		const element = document.querySelector('bame-devtools');
		expect(element).not.toBeNull();
		expect(binding.current?.busy).toBe(false);
		act(() => binding.current?.setArenaBusy(true));
		expect(binding.current?.busy).toBe(true);
		act(() => binding.current?.setArenaBusy(false));
		act(() => store.pick('marks:erase'));
		expect(binding.current?.pick).toMatchObject({
			actionId: 'marks:erase',
			target: 'mark',
		});
		act(() => binding.current?.pick?.onPick('m1'));
		expect(edit).toHaveBeenCalledWith('marks:erase', { mark: 'm1' });
		expect(store.getSnapshot().panelMode).toBe('open');
		const preview = { id: 'x' };
		act(() => {
			store.scrub(0, 1);
			store.setPreview(preview);
		});
		expect(binding.current?.preview).toBe(preview);
	});

	it('bumps revision when the host replaces the match', async () => {
		const { binding } = await setup();
		const element = document.querySelector('bame-devtools') as Element & {
			host: import('./element/index.js').DevtoolsHost | null;
		};
		const history = element.host?.history;
		const match = await history?.getMatch();
		expect(binding.current?.revision).toBe(0);
		await act(async () => {
			if (match) await history?.loadMatch(match);
		});
		expect(binding.current?.revision).toBe(1);
	});

	it('portals slot content into the element', async () => {
		await setup({
			slots: {
				lab: createElement('p', { className: 'previews' }, 'Dice'),
			},
		});
		const slotted = document.querySelector('bame-devtools > [slot="lab"]');
		expect(slotted?.querySelector('.previews')?.textContent).toBe('Dice');
	});

	it('follows the language it is given', async () => {
		const { store, update } = await setup({ locale: 'en' });
		act(() => store.open());
		const tab = () =>
			document
				.querySelector('bame-devtools')
				?.shadowRoot?.querySelector('[role="tab"]')
				?.textContent?.trim();
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0));
		});
		expect(tab()).toBe('Players');
		await update({
			locale: 'es',
			messages: { es: { devtools: { 'tab.players': 'Jugadores' } } },
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0));
		});
		expect(tab()).toBe('Jugadores');
	});

	it('does nothing when disabled', async () => {
		const { binding } = await setup({}, false);
		expect(document.querySelector('bame-devtools')).toBeNull();
		expect(binding.current).toMatchObject({
			busy: false,
			pick: null,
			revision: 0,
			mount: null,
		});
	});
});

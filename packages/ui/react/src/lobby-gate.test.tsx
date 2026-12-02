// @vitest-environment happy-dom

import { createBame, defineGame } from '@bame/core';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { BameProvider } from './hooks.js';
import { LobbyGate, useLobbyGate } from './lobby-gate.js';

const cleanups: (() => Promise<void>)[] = [];
async function render(element: ReactNode) {
	(
		globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
	).IS_REACT_ACT_ENVIRONMENT = true;
	const container = document.createElement('div');
	document.body.appendChild(container);
	const root = createRoot(container);
	await act(async () => root.render(element));
	cleanups.push(async () => {
		await act(async () => root.unmount());
		container.remove();
	});
	return container;
}

afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

const twoPlayerGame = defineGame({
	name: 'gate-game',
	players: 2,
	setup: () => ({ ok: true }),
	moves: { pass: () => {} },
});

describe('LobbyGate', () => {
	it('throws when useLobbyGate is called outside LobbyGate.Root', async () => {
		function BadProbe() {
			useLobbyGate();
			return null;
		}
		await expect(render(<BadProbe />)).rejects.toThrow(
			'useLobbyGate must be used inside <LobbyGate.Root>',
		);
	});

	it('transitions Idle -> WaitingRoom -> Match and handles errors & leave', async () => {
		const api = createBame({ games: [twoPlayerGame] });

		const hostEl = await render(
			<BameProvider bame={api} userId="host">
				<LobbyGate.Root game={twoPlayerGame} className="gate">
					<LobbyGate.Idle>
						<LobbyGate.CreateButton isPrivate>
							Create Room
						</LobbyGate.CreateButton>
						<LobbyGate.JoinByCodeForm />
					</LobbyGate.Idle>
					<LobbyGate.WaitingRoom>
						<LobbyGate.CodeBadge />
						<LobbyGate.MemberSummary />
						<LobbyGate.MemberList />
						<LobbyGate.ReadyButton />
						<LobbyGate.StartButton />
						<LobbyGate.LeaveButton />
					</LobbyGate.WaitingRoom>
					<LobbyGate.Error />
					<LobbyGate.Match>
						{({ matchId, leave }) => (
							<div>
								<span data-match-id="">{matchId}</span>
								<button type="button" data-leave-match="" onClick={leave}>
									Exit
								</button>
							</div>
						)}
					</LobbyGate.Match>
				</LobbyGate.Root>
			</BameProvider>,
		);

		expect(hostEl.querySelector('[data-bame-lobby-idle]')).not.toBeNull();
		expect(hostEl.querySelector('[data-bame-lobby-waiting]')).toBeNull();

		await act(async () => {
			(
				hostEl.querySelector('[data-bame-lobby-create]') as HTMLButtonElement
			).click();
		});

		expect(hostEl.querySelector('[data-bame-lobby-idle]')).toBeNull();
		expect(hostEl.querySelector('[data-bame-lobby-waiting]')).not.toBeNull();
		expect(hostEl.querySelector('[data-bame-lobby-start]')).toBeNull();
		const code =
			hostEl.querySelector('[data-bame-lobby-code]')?.textContent?.trim() ?? '';
		expect(code).toHaveLength(6);

		// Guest renders and joins using JoinByCodeForm (also test invalid code error first)
		const guestEl = await render(
			<BameProvider bame={api} userId="guest">
				<LobbyGate.Root game={twoPlayerGame}>
					<LobbyGate.Idle>
						<LobbyGate.JoinByCodeForm />
					</LobbyGate.Idle>
					<LobbyGate.WaitingRoom>
						<LobbyGate.ReadyButton />
						<LobbyGate.StartButton hideUntilCanStart={false} />
					</LobbyGate.WaitingRoom>
					<LobbyGate.Error />
					<LobbyGate.Match>
						{({ matchId }) => <span data-guest-match="">{matchId}</span>}
					</LobbyGate.Match>
				</LobbyGate.Root>
			</BameProvider>,
		);

		const input = guestEl.querySelector(
			'[data-bame-lobby-code-input]',
		) as HTMLInputElement;
		const form = guestEl.querySelector(
			'[data-bame-lobby-join-form]',
		) as HTMLFormElement;

		const setInputValue = (val: string) => {
			const setter = Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				'value',
			)?.set;
			setter?.call(input, val);
			input.dispatchEvent(new Event('input', { bubbles: true }));
		};

		await act(async () => {
			setInputValue('BAD999');
		});
		await act(async () => {
			form.dispatchEvent(
				new Event('submit', { bubbles: true, cancelable: true }),
			);
		});
		expect(guestEl.querySelector('[role="alert"]')).not.toBeNull();

		await act(async () => {
			setInputValue(code);
		});
		await act(async () => {
			form.dispatchEvent(
				new Event('submit', { bubbles: true, cancelable: true }),
			);
		});

		expect(guestEl.querySelector('[data-bame-lobby-waiting]')).not.toBeNull();
		// Non-host never sees StartButton even with hideUntilCanStart={false}
		expect(guestEl.querySelector('[data-bame-lobby-start]')).toBeNull();

		// Host now sees StartButton and starts the match
		const startBtn = hostEl.querySelector(
			'[data-bame-lobby-start]',
		) as HTMLButtonElement;
		expect(startBtn).not.toBeNull();
		await act(async () => {
			startBtn.click();
		});

		const hostMatchEl = hostEl.querySelector('[data-match-id]');
		expect(hostMatchEl?.textContent).toBeTruthy();
		expect(guestEl.querySelector('[data-guest-match]')?.textContent).toBe(
			hostMatchEl?.textContent,
		);

		await act(async () => {
			(hostEl.querySelector('[data-leave-match]') as HTMLButtonElement).click();
		});
		expect(hostEl.querySelector('[data-bame-lobby-idle]')).not.toBeNull();
	});
});

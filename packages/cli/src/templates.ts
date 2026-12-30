export type TemplateType = 'console' | 'react';

export const GAME_TEMPLATE = `import {
	defineGame,
	type EndIfContext,
	invalid,
	type MoveContext,
	type SetupContext,
} from '@bame/core';

export interface GameState {
	sticks: number;
}

export interface GameConfig {
	sticks?: number;
}

function setup({ config }: SetupContext<GameConfig>): GameState {
	return { sticks: config?.sticks ?? 15 };
}

function take({ state }: MoveContext<GameState>, count: number) {
	if (![1, 2, 3].includes(count) || count > state.sticks) {
		return invalid('Take 1, 2, or 3 sticks (up to remaining sticks)');
	}
	state.sticks -= count;
}

function endIf({ state, player }: EndIfContext<GameState, GameConfig>) {
	if (state.sticks === 0) {
		return { winner: player.id };
	}
	return undefined;
}

export const game = defineGame({
	name: 'my-game',
	players: 2,
	setup,
	moves: { take },
	endIf,
	// Players may see everything. With secrets, define \`view\` instead.
	publicState: true,
});
`;

export const GAME_CONTRACT_TEST_TEMPLATE = `import { defineGameContract } from '@bame/core/testing';
import { describe, it } from 'vitest';
import { game } from './game';

defineGameContract({
	game,
	describe,
	it,
	sampleMove: (sim) => {
		const take = Math.min(1, sim.state.sticks);
		if (take < 1) return null;
		return {
			playerId: sim.turn.currentPlayerId,
			move: 'take',
			args: [take],
		};
	},
});
`;

export const CONSOLE_PLAY_TEMPLATE = `import { runConsoleGame } from '@bame/console';
import { game } from './game';

await runConsoleGame({
	game,
	players: ['alice', 'bob'],
	render: (view, { print }) => {
		const sticksVisual = '| '.repeat(view.state.sticks).trim() || '(none)';
		print(\`  Sticks remaining (\${view.state.sticks}): \${sticksVisual}\`);
	},
	onTurn: async ({ playerId, ask, move }) => {
		const raw = await ask(\`  [\${playerId}] Take 1, 2, or 3 sticks: \`);
		await move('take', Number(raw));
	},
});
`;

export const REACT_INDEX_HTML_TEMPLATE = (title: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;

export const REACT_MAIN_TEMPLATE = `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
`;

export const REACT_SERVER_HANDLER_TEMPLATE = `import { type BameInstance, createBame, createBameHandler } from '@bame/core';
import { game } from '../game';

const RUNTIME_KEY = Symbol.for('bame.starter.runtime');

function getServerBame(): BameInstance {
	const store = globalThis as Record<PropertyKey, unknown>;
	if (!store[RUNTIME_KEY]) {
		store[RUNTIME_KEY] = createBame({ games: [game] });
	}
	return store[RUNTIME_KEY] as BameInstance;
}

export function buildBameHandler(bame: BameInstance = getServerBame()) {
	return createBameHandler(bame, { unsafeTrustClientIds: true });
}
`;

export const REACT_VITE_CONFIG_TEMPLATE = `import { bameVitePlugin } from '@bame/server-vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [react(), bameVitePlugin()],
});
`;

export const REACT_APP_TEMPLATE = `import {
	createBame,
	createBameClient,
	type GameResult,
	type MatchStatus,
	readInvitation,
	stripInvitationParams,
} from '@bame/core';
import {
	BameProvider,
	useBame,
	useLobby,
	useLocalMatch,
	useMatch,
	useMatchResult,
	useProfile,
} from '@bame/react';
import { useState } from 'react';
import { game } from './game';

const localBame = createBame({ games: [game] });
const onlineBame = createBameClient({ url: '/api/bame' });
const LOCAL_PLAYERS = ['Alice', 'Bob'] as const;

function NimArena({
	state,
	turn,
	status,
	result,
	error,
	canMove,
	onTake,
	onAction,
	actionLabel,
}: {
	state: { sticks: number };
	turn: { currentPlayerId: string };
	status: MatchStatus | null;
	result?: GameResult;
	error: string | null;
	canMove: (move: 'take', count: number) => boolean;
	onTake: (count: number) => void;
	onAction?: () => void;
	actionLabel?: string;
}) {
	const matchResult = useMatchResult(status, result);

	return (
		<div>
			<p>Sticks remaining: {state.sticks}</p>
			<p>Current Turn: {turn.currentPlayerId}</p>
			{error && <p role="alert">{error}</p>}
			{status === 'active' ? (
				<div>
					{[1, 2, 3].map((count) => (
						<button
							key={count}
							type="button"
							disabled={!canMove('take', count)}
							onClick={() => onTake(count)}
						>
							Take {count}
						</button>
					))}
				</div>
			) : (
				matchResult && (
					<div>
						<p>
							{matchResult.outcome === 'win'
								? \`Winner: \${matchResult.winners.join(', ')}!\`
								: matchResult.outcome === 'loss'
									? 'Everybody lost!'
									: 'Draw Game!'}
						</p>
						{onAction && (
							<button type="button" onClick={onAction}>
								{actionLabel ?? 'Play Again'}
							</button>
						)}
					</div>
				)
			)}
		</div>
	);
}

function HotseatGame() {
	const { userId, setUserId } = useBame();
	const { state, turn, status, result, moves, canMove, error, restart } =
		useLocalMatch(game, { players: LOCAL_PLAYERS });
	const { profile, stats } = useProfile(turn?.currentPlayerId, game.name);

	if (!state || !turn || !status) return <p>Starting hotseat match...</p>;

	return (
		<section>
			<div>
				<span>Active Seat: </span>
				{LOCAL_PLAYERS.map((player) => (
					<button
						key={player}
						type="button"
						aria-pressed={userId === player}
						onClick={() => setUserId(player)}
					>
						{player}
					</button>
				))}
			</div>
			{profile && stats && (
				<p>
					{profile.displayName} — W:{stats.wins} L:{stats.losses} D:{stats.draws}
				</p>
			)}
			<NimArena
				state={state}
				turn={turn}
				status={status}
				result={result}
				error={error}
				canMove={canMove}
				onTake={(count) => void moves.take(count)}
				actionLabel="Play Again"
				onAction={() => void restart()}
			/>
		</section>
	);
}

function OnlineMatch({
	matchId,
	onLeave,
}: {
	matchId: string;
	onLeave: () => void;
}) {
	const { state, turn, status, result, moves, canMove, error } = useMatch(
		game,
		matchId,
	);
	if (!state || !turn || !status) return <p>Connecting to match...</p>;
	return (
		<NimArena
			state={state}
			turn={turn}
			status={status}
			result={result}
			error={error}
			canMove={canMove}
			onTake={(count) => void moves.take(count)}
			actionLabel="Back to Lobby"
			onAction={onLeave}
		/>
	);
}

function OnlineLobbyView({ initialInvite }: { initialInvite?: string }) {
	const {
		lobby,
		matchId,
		isHost,
		canStart,
		acting,
		error,
		create,
		joinByCode,
		start,
		leave,
		reset,
	} = useLobby();
	const [code, setCode] = useState(initialInvite ?? '');

	if (matchId) {
		return (
			<OnlineMatch
				matchId={matchId}
				onLeave={() => {
					if (lobby?.status === 'open') {
						void leave().catch(() => reset());
					} else {
						reset();
					}
				}}
			/>
		);
	}

	if (lobby) {
		return (
			<div>
				<p>Code: {lobby.code ?? 'Public'}</p>
				<p>
					Players ({lobby.members.length}/{lobby.maxPlayers}):{' '}
					{lobby.members.map((m) => m.userId).join(', ')}
				</p>
				{isHost && canStart && (
					<button type="button" onClick={() => void start().catch(() => {})}>
						Start Match
					</button>
				)}
				<button
					type="button"
					onClick={() => void leave().catch(() => reset())}
				>
					Leave
				</button>
			</div>
		);
	}

	return (
		<div>
			{initialInvite && (
				<p>
					Invite code: <code>{initialInvite}</code>
				</p>
			)}
			<button
				type="button"
				disabled={acting}
				onClick={() => void create({ game, isPrivate: true }).catch(() => {})}
			>
				Create Lobby
			</button>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					if (code.trim()) void joinByCode(code).catch(() => {});
				}}
			>
				<input
					type="text"
					value={code}
					onChange={(e) => setCode(e.target.value.toUpperCase())}
					placeholder="Enter 6-letter code..."
				/>
				<button type="submit" disabled={acting || !code.trim()}>
					Join
				</button>
			</form>
			{error && <p role="alert">{error}</p>}
		</div>
	);
}

export default function App() {
	const initialInvite =
		typeof window !== 'undefined'
			? readInvitation(new URL(window.location.href))?.lobbyCode
			: undefined;
	const [mode, setMode] = useState<'hotseat' | 'online'>(
		initialInvite ? 'online' : 'hotseat',
	);
	const [localUser, setLocalUser] = useState<string>(LOCAL_PLAYERS[0]);
	const [onlineUser, setOnlineUser] = useState(
		() => \`player-\${Math.random().toString(36).slice(2, 6)}\`,
	);

	return (
		<main style={{ maxWidth: 640, margin: '2rem auto', fontFamily: 'sans-serif' }}>
			<header style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
				<button type="button" onClick={() => setMode('hotseat')}>
					Hotseat
				</button>
				<button
					type="button"
					onClick={() => {
						if (typeof window !== 'undefined' && initialInvite) {
							window.history.replaceState(
								{},
								'',
								stripInvitationParams(new URL(window.location.href)),
							);
						}
						setMode('online');
					}}
				>
					Online Lobby
				</button>
			</header>

			{mode === 'hotseat' ? (
				<BameProvider
					bame={localBame}
					userId={localUser}
					onUserIdChange={setLocalUser}
				>
					<HotseatGame />
				</BameProvider>
			) : (
				<BameProvider
					bame={onlineBame}
					userId={onlineUser}
					onUserIdChange={setOnlineUser}
					persist="session"
				>
					<div style={{ marginBottom: 12 }}>
						<label>
							Player ID:{' '}
							<input
								value={onlineUser}
								onChange={(e) => setOnlineUser(e.target.value)}
							/>
						</label>
					</div>
					<OnlineLobbyView initialInvite={initialInvite} />
				</BameProvider>
			)}
		</main>
	);
}
`;

export const createTsconfigJson = (isReact: boolean) => ({
	compilerOptions: {
		target: 'ES2022',
		lib: isReact ? ['ES2022', 'DOM', 'DOM.Iterable'] : ['ES2022'],
		module: 'ESNext',
		moduleResolution: 'bundler',
		strict: true,
		skipLibCheck: true,
		noEmit: true,
		...(isReact ? { jsx: 'react-jsx' } : {}),
	},
	include: isReact ? ['src', 'vite.config.ts'] : ['src'],
});

export const createPackageJson = (name: string, isReact: boolean) => ({
	name,
	version: '0.1.0',
	private: true,
	type: 'module',
	scripts: isReact
		? {
				dev: 'vite',
				build: 'tsc --noEmit && vite build',
				test: 'vitest run',
				typecheck: 'tsc --noEmit',
			}
		: {
				play: 'tsx src/play.ts',
				test: 'vitest run',
				typecheck: 'tsc --noEmit',
			},
	dependencies: {
		'@bame/core': '^0.2.0',
		...(isReact
			? { '@bame/react': '^0.2.0', react: '^19.0.0', 'react-dom': '^19.0.0' }
			: { '@bame/console': '^0.2.0' }),
	},
	devDependencies: {
		...(isReact
			? {
					'@bame/server-vite': '^0.2.0',
					'@types/react': '^19.0.0',
					'@types/react-dom': '^19.0.0',
					'@vitejs/plugin-react': '^5.0.0',
					vite: '^8.0.0',
				}
			: { tsx: '^4.19.0' }),
		typescript: '^5.0.0',
		vitest: '^4.0.18',
	},
});

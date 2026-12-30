# Bame — AI Agent Game Development Guide (`AGENTS.md`)

You are building a turn-based game using **Bame** (`@bame/core`, `@bame/console`, `@bame/react`, `@bame/board`, `@bame/storage-local`, `@bame/storage-supabase`, `@bame/storage-firestore`, `@bame/server-node`, `@bame/server-vite`).
Follow every rule in this file strictly so the game compiles and runs with **zero TypeScript or runtime errors** on the first attempt.

---

## 1. The 6 Golden Rules (Read First)

1. **Always write `setup`, `moves`, `view`, and `endIf` as named top-level functions** with explicit context types (`SetupContext`, `MoveContext<State>`, `ViewContext<State>`, `EndIfContext<State>`) and pass them into `defineGame({ ... })`. Do not inline large anonymous functions inside `defineGame`.
2. **Never use `Math.random()` or `Date.now()` inside game logic.** Always use the deterministic `random` helper provided in `SetupContext` and `MoveContext`:
   - `random.int(min, max)` — inclusive integer in `[min, max]` (e.g. `random.int(1, 6)` for a 6-sided die)
   - `random.dice(count, sides = 6)` — rolls `count` dice and returns `number[]` (e.g. `random.dice(2, 6)` $\to$ `[4, 2]`)
   - `random.weighted([{ item, weight }, ...])` — picks an item proportionally by weight
   - `random.next()` — float in `[0, 1)`
   - `random.pick(array)` — picks one element from a non-empty array
   - `random.shuffle(array)` — returns a new shuffled copy of `array`
3. **Understand Turn Rotation (`keepTurn`, `endTurn(nextPlayerId?)`, and `allowOutOfTurn`):**
   - **By default**, every valid move by the active player advances the turn clockwise to the next player.
   - **Multi-step turns / phases (Risk, Catan, Singleplayer):** Call `keepTurn()` (or `return keepTurn()`) inside moves that should **not** pass the turn to the next player.
   - **Custom turn order (Catan snake draft, UNO Reverse/Skip):** Call `endTurn(nextPlayerId)` (or `return endTurn(nextPlayerId)`) to jump directly to a specific player.
   - **Simultaneous answers (robber discards on a 7, votes, Rock-Paper-Scissors, 7 Wonders):** Call `waitFor('all')` or `waitFor(ids)`, then `waitFor(remainingIds)` after each answer and `waitFor(null)` after the last. Answers that arrive together never conflict. If an answer changes what the others are deciding, call `waitFor(ids, { newQuestion: true })`. `waitFor` keeps the turn; to pass it and open the next one with a question, do both in one move: `waitFor('all'); return endTurn();`. To open the match this way, use `firstTurn: () => ({ waitFor: 'all' })`.
   - **Out-of-Turn Moves (Catan market trade responses):** Configure `turn: { allowOutOfTurn: ['acceptTrade', 'declineTrade'] }` (specific moves allowed by non-active players during another player's turn) or `allowOutOfTurn: true` (every move, by any player). Moves sent at the same instant conflict and one must be retried, so prefer `waitFor` when several players answer.
   - **Free-for-all (Snap, Dobble, buzzers, real-time auctions):** List the moves in `turn: { raceMoves: ['grab'] }`. Anyone may make them at any moment; they never use up or end the turn, and they never conflict: the first to arrive wins and your rules refuse the rest. The move **must** validate against the current state and take what the player was reacting to as an argument: `grab: ({ state, player }, cardId: string) => { if (state.card?.id !== cardId || state.takenBy) return invalid('Too late'); state.takenBy = player.id; }`. In the UI, enable them with `canMove('grab', cardId)`, not `isMyTurn` or `acting`.
   - **Who starts:** The first seat (the lobby host) by default. Set `firstTurn: ({ state, players, config, random }) => ({ playerId })` to choose.
   - **Leaving:** By default a forfeit ends the match: a single remaining opponent wins, several share no winner. Define `onForfeit: ({ state, player }) => { ... }` to return the leaver's cards and let the others play on. It runs while anyone else remains, then `endIf` runs; if that gives no result, a single remaining player still wins, so **co-op and team games must decide in `endIf`** (e.g. `if (state.abandoned) return { winners: [] }`). Rules that count players must skip `turn.eliminated`.
   - **Absent players:** Set `turnTimeout: { ms: 60_000, action: ({ state, player }) => ({ move: 'pass' }) }` (or return `'forfeit'`). The server plays it; show the countdown from `view.deadline`, and test it with `simulate(...).expire()`.
   - **Chess clocks:** Add `bank: { ms: 300_000, incrementMs: 3000 }` to `turnTimeout` (with or without `ms`) for a budget per player over the whole match. `action` receives `clock: 'turn' | 'bank'`, e.g. to forfeit only on an empty bank. Draw each player's clock with `bankLeft(view, playerId)` from `@bame/core`.
4. **Never `throw new Error()` for illegal player moves.** Return `invalid('Clear message explaining why the move is illegal')` (or `ctx.invalid(...)`). Returning `invalid(...)` leaves state and turn unchanged and surfaces the message in `result.error` / `useMatch().error`.
5. **State Mutation:** Inside a move function, you may either **mutate `state` in place** (the engine clones state before running your move) and return `void` / `keepTurn()` / `endTurn()`, **or** return a new state object.
6. **Always verify complex games headlessly with `simulate()`** from `@bame/core/testing` before wiring the UI.

---

## 2. `@bame/core` Exact API & Types

```ts
import {
	defineGame,
	invalid,
	keepTurn,
	endTurn,
	createBame,
	createBameHandler,
	createBameClient,
	memoryStorage,
	memoryRealtime,
	type SetupContext,
	type MoveContext,
	type ViewContext,
	type EndIfContext,
	type GameResult,
} from '@bame/core';
```

### Context Signatures
- **`SetupContext<TConfig = unknown>`**:
  `{ players: PlayerRef[]; config: TConfig; random: GameRandom }` $\to$ returns `TState`
- **`MoveContext<TState, TConfig = unknown>`**:
  `{ state: TState; player: PlayerRef; players: PlayerRef[]; turn: TurnState; config: TConfig; random: GameRandom; timedOut?: boolean; waitFor(ids, options?: { newQuestion?: boolean }): void; eliminate(playerId: string): void; keepTurn(): TurnDirective; endTurn(nextPlayerId?: string): TurnDirective; invalid(reason: string): InvalidMove; notify(notification: GameNotificationInput): void }`
- **`ViewContext<TState, TConfig = unknown>`**:
  `{ state: TState; playerId: string | null; players: PlayerRef[]; turn: TurnState; config: TConfig }` $\to$ returns `TView`
  - `playerId` is `null` for a spectator: always handle it, and return no secrets (`playerId === null ? null : state.hands[playerId]`).
  - Without a `view`, every player receives the **whole** state, secrets included. Define one whenever something is hidden (hands, decks, sealed choices); otherwise set `publicState: true` in `defineGame` to say so and silence the server's warning.
- **`EndIfContext<TState, TConfig = unknown>`**:
  `{ state: TState; player: PlayerRef; players: PlayerRef[]; turn: TurnState; config: TConfig }` $\to$ returns `GameResult | undefined`
  - Return `undefined` while the game is still active.
  - Return `{ winner: player.id, scores?: { ... }, reason?: '...' }` when a player wins.
  - Return `{ winners: [...ids] }` when several players win (teams, co-op, a tie for first): everyone listed won, everyone else lost. `{ winners: [] }` means everybody lost.
  - Return `{ draw: true }` or `{ winner: null }` for a draw. It counts as a draw for **every** player, so do not use it for a tie between only some of them.
  - `playerOutcome(result, playerId)` from `@bame/core` returns `'win' | 'loss' | 'draw'`.

---

## 3. Advanced Board Game Patterns (Catan & Risk)

### A. Snake Draft, Out-of-Turn Market Trades, & Notifications (Catan Pattern)
```ts
export const catan = defineGame({
	name: 'catan',
	players: { min: 2, max: 6 },
	turn: {
		// Allow other players to accept trades or discard cards on a 7 during the active player's turn!
		allowOutOfTurn: ['acceptTrade', 'declineTrade', 'discardRobberCards'],
	},
	setup,
	moves: {
		placeInitialSettlement: ({ state, player, players, endTurn }, vertexId: string) => {
			// Snake draft: 0 -> 1 -> 2 -> 2 -> 1 -> 0
			// Compute nextPlayerId and pass it to endTurn(nextPlayerId):
			return endTurn(nextPlayerId);
		},
		proposeTrade: ({ state, player, keepTurn, notify }, give: string, want: string) => {
			state.activeTrade = { from: player.id, give, want };
			notify({
				to: 'opponents',
				type: 'trade_offer',
				message: `${player.id} offers 1 ${give} for 1 ${want}`,
				data: { give, want },
			});
			return keepTurn();
		},
		acceptTrade: ({ state, player, invalid }) => {
			if (!state.activeTrade) return invalid('No active trade offer');
			if (state.activeTrade.from === player.id) return invalid('Cannot accept your own offer');
			// Execute trade Swap...
			state.activeTrade = null;
			// Because this is an out-of-turn move, the turn automatically stays on the turn owner!
		},
	},
	view,
	endIf,
});
```

### B. Multi-Phase Strategy Turn (Risk Pattern: Reinforce $\to$ Attack $\to$ Fortify)
```ts
import {
	defineGame,
	invalid,
	keepTurn,
	type EndIfContext,
	type MoveContext,
	type SetupContext,
} from '@bame/core';

export type TurnPhase = 'reinforce' | 'attack' | 'fortify';

export interface Territory {
	id: string;
	name: string;
	owner: string;
	troops: number;
	neighbors: string[];
}

export interface RiskState {
	phase: TurnPhase;
	reinforcementsLeft: number;
	territories: Record<string, Territory>;
}

function setup({ players }: SetupContext): RiskState {
	const [p1, p2] = players;
	return {
		phase: 'reinforce',
		reinforcementsLeft: 3,
		territories: {
			alaska: { id: 'alaska', name: 'Alaska', owner: p1.id, troops: 3, neighbors: ['kamchatka', 'northwest'] },
			northwest: { id: 'northwest', name: 'Northwest Territory', owner: p1.id, troops: 2, neighbors: ['alaska', 'ontario'] },
			ontario: { id: 'ontario', name: 'Ontario', owner: p2.id, troops: 3, neighbors: ['northwest'] },
			kamchatka: { id: 'kamchatka', name: 'Kamchatka', owner: p2.id, troops: 2, neighbors: ['alaska'] },
		},
	};
}

function deploy({ state, player }: MoveContext<RiskState>, territoryId: string, count: number) {
	if (state.phase !== 'reinforce') return invalid('You can only deploy during the reinforce phase');
	const t = state.territories[territoryId];
	if (!t || t.owner !== player.id) return invalid('You do not own that territory');
	if (!Number.isInteger(count) || count < 1 || count > state.reinforcementsLeft) {
		return invalid(`Deploy between 1 and ${state.reinforcementsLeft} troops`);
	}
	t.troops += count;
	state.reinforcementsLeft -= count;
	if (state.reinforcementsLeft === 0) state.phase = 'attack';
	return keepTurn();
}

function attack({ state, player, random }: MoveContext<RiskState>, fromId: string, toId: string) {
	if (state.phase !== 'attack') return invalid('You can only attack during the attack phase');
	const from = state.territories[fromId];
	const to = state.territories[toId];
	if (!from || !to || from.owner !== player.id || to.owner === player.id) return invalid('Invalid territories');
	if (!from.neighbors.includes(toId) || from.troops < 2) return invalid('Cannot attack from this territory');

	const attackDice = Math.min(3, from.troops - 1);
	const defendDice = Math.min(2, to.troops);
	const aRolls = Array.from({ length: attackDice }, () => random.int(1, 6)).sort((a, b) => b - a);
	const dRolls = Array.from({ length: defendDice }, () => random.int(1, 6)).sort((a, b) => b - a);

	for (let i = 0; i < Math.min(aRolls.length, dRolls.length); i++) {
		if (aRolls[i] > dRolls[i]) to.troops -= 1;
		else from.troops -= 1;
	}
	if (to.troops <= 0) {
		to.owner = player.id;
		const moveIn = Math.min(attackDice, from.troops - 1);
		from.troops -= moveIn;
		to.troops = moveIn;
	}
	return keepTurn();
}

function endTurnPhase({ state, player, players }: MoveContext<RiskState>) {
	if (state.phase === 'reinforce' && state.reinforcementsLeft > 0) {
		return invalid('Deploy all reinforcements first');
	}
	const nextIdx = (players.findIndex((p) => p.id === player.id) + 1) % players.length;
	const nextPlayer = players[nextIdx];
	const owned = Object.values(state.territories).filter((t) => t.owner === nextPlayer.id).length;
	state.phase = 'reinforce';
	state.reinforcementsLeft = Math.max(3, Math.floor(owned / 3));
}

function endIf({ state }: EndIfContext<RiskState>) {
	const owners = new Set(Object.values(state.territories).map((t) => t.owner));
	if (owners.size === 1) return { winner: [...owners][0] };
	return undefined;
}

export const miniRisk = defineGame({
	name: 'mini-risk',
	players: { min: 2, max: 6 },
	setup,
	moves: { deploy, attack, endTurnPhase },
	endIf,
});
```

---

## 4. UI Adapter Recipes

### A. Terminal (`@bame/console`)

```ts
import { runConsoleGame } from '@bame/console';
import { myGame } from './game';

await runConsoleGame({
	game: myGame,
	mode: 'local', // 'local' (singleplayer / pass-and-play) OR 'online' (multi-terminal via createBameClient)
	players: ['alice', 'bob'], // Optional in 'local' mode
	render: (view, { print, style: c, box }) => {
		print(
			box(JSON.stringify(view.state, null, 2), {
				title: c.cyan(`Turn #${view.turn.number}`),
			}),
		);
	},
	onTurn: async ({ playerId, ask, move, style: c }) => {
		const raw = await ask(`${c.cyan('›')} [${c.bold(playerId)}] Enter move arg: `);
		await move('myMoveName', raw);
	},
});
```

### B. React (`@bame/react`)

`@bame/react` is 100% headless (no rendered HTML, CSS, or copy). Compose its hooks directly (`useLocalMatch` for singleplayer/hotseat, `useLobby` for online rooms, `useProfile` for player stats, `useMatchResult` for outcomes, and `usePassAndPlayGuard` for turn privacy) with your own UI components:

#### 1. Singleplayer or Local Hotseat React Game (`useLocalMatch` + Hooks)
```tsx
'use client';

import { createBame } from '@bame/core';
import {
	BameProvider,
	useBame,
	useLocalMatch,
	useMatchResult,
	usePassAndPlayGuard,
	useProfile,
} from '@bame/react';
import { myGame } from '../game';

const bame = createBame({ games: [myGame] });
const PLAYERS = ['alice', 'bob'] as const;

function PlayerBadge({ userId }: { userId: string }) {
	const { profile, stats } = useProfile(userId, myGame.name);
	if (!profile || !stats) return null;
	return <span>{profile.displayName}: {stats.wins}W / {stats.losses}L</span>;
}

function LocalGameScreen() {
	const { userId, setUserId } = useBame();
	const {
		state,
		turn,
		status,
		result,
		error,
		moves,
		canMove,
		undo,
		forfeit,
		restart,
	} = useLocalMatch(myGame, {
		players: PLAYERS,
		autoSwitchSeat: true, // Automatically updates active userId on turn change
	});
	const matchResult = useMatchResult(status, result);
	const guard = usePassAndPlayGuard({ currentPlayerId: turn?.currentPlayerId });

	if (!state || !turn) return <div>Loading match...</div>;

	return (
		<div>
			<div>
				<span>Active Seat: </span>
				{PLAYERS.map((player) => (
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
			<div>
				{PLAYERS.map((p) => (
					<PlayerBadge key={p} userId={p} />
				))}
			</div>
			{guard.isHidden ? (
				<button type="button" onClick={guard.reveal}>
					Pass device to {guard.playerId} — Reveal
				</button>
			) : (
				<>
					<p>
						Active Player: {turn.currentPlayerId} (Turn #{turn.number})
					</p>
					{error && <p role="alert">{error}</p>}
					{status === 'active' ? (
						<>
							<button
								type="button"
								disabled={!canMove('myMoveName', 'arg1')}
								onClick={() => moves.myMoveName('arg1')}
							>
								Make Move
							</button>
							<button type="button" onClick={() => undo()}>
								Undo
							</button>
							<button type="button" onClick={() => forfeit()}>
								Forfeit
							</button>
						</>
					) : (
						matchResult && (
							<div>
								<p>{matchResult.winners.length > 0 ? `Winner: ${matchResult.winners.join(', ')}` : matchResult.outcome === 'loss' ? 'Everybody lost!' : 'Draw!'}</p>
								<button type="button" onClick={restart}>Play Again</button>
							</div>
						)
					)}
				</>
			)}
		</div>
	);
}

export default function Page() {
	return (
		<BameProvider bame={bame} userId="alice">
			<LocalGameScreen />
		</BameProvider>
	);
}
```

#### 2. Online Multiplayer React Game (`useLobby` + `useMatch`)
```tsx
'use client';

import { createBameClient } from '@bame/core';
import {
	BameProvider,
	useLobby,
	useMatch,
	useMatchResult,
	useProfile,
} from '@bame/react';
import { useState } from 'react';
import { myGame } from '../game';

const bameClient = createBameClient({ url: '/api/bame' });

function OnlineMatchArena({
	matchId,
	onLeave,
}: {
	matchId: string;
	onLeave: () => void;
}) {
	const { state, turn, status, result, moves, canMove, error } = useMatch(
		myGame,
		matchId,
	);
	const matchResult = useMatchResult(status, result);
	if (!state || !turn) return <div>Connecting...</div>;

	return (
		<div>
			{status === 'active' ? (
				<button
					type="button"
					disabled={!canMove('myMoveName', 'arg1')}
					onClick={() => moves.myMoveName('arg1')}
				>
					Make Move
				</button>
			) : (
				matchResult && (
					<div>
						<p>{matchResult.winners.length > 0 ? `Winner: ${matchResult.winners.join(', ')}` : matchResult.outcome === 'loss' ? 'Everybody lost!' : 'Draw!'}</p>
						<button type="button" onClick={onLeave}>Back to Lobby</button>
					</div>
				)
			)}
			{error && <p role="alert">{error}</p>}
		</div>
	);
}

function OnlineLobbyFlow() {
	const { lobby, matchId, isHost, canStart, error, create, joinByCode, start, leave, reset } =
		useLobby();
	const { profile, stats } = useProfile(undefined, myGame.name);
	const [code, setCode] = useState('');

	return (
		<>
			{profile && stats && (
				<span>{profile.displayName}: {stats.wins}W / {stats.losses}L</span>
			)}
			{matchId ? (
				<OnlineMatchArena
					matchId={matchId}
					onLeave={() => (lobby?.status === 'open' ? void leave() : reset())}
				/>
			) : lobby ? (
				<div>
					<p>Code: {lobby.code}</p>
					{isHost && canStart && (
						<button type="button" onClick={() => void start()}>
							Start Online Match
						</button>
					)}
				</div>
			) : (
				<div>
					<button type="button" onClick={() => void create({ game: myGame, isPrivate: true })}>
						Create Private Lobby
					</button>
					<input value={code} onChange={(e) => setCode(e.target.value)} />
					<button type="button" onClick={() => void joinByCode(code)}>Join</button>
					{error && <p role="alert">{error}</p>}
				</div>
			)}
		</>
	);
}

export default function OnlinePage() {
	return (
		<BameProvider bame={bameClient} persist="local">
			<OnlineLobbyFlow />
		</BameProvider>
	);
}
```

### C. Long-Running Async Matches, Interrupts (`waitFor`), Notifications & Auth
- **Pause a turn to wait on specific non-active players (e.g. Catan Robber discard or reaction cards):**
  Call `ctx.waitFor(['bob', 'charlie'])` (or `'opponents'` / `'all'`) inside a move, and call `ctx.waitFor(null)` once all responses are complete. Any player in `turn.waitingFor` is automatically permitted to act and `useMatch().isWaitingForMe` becomes `true`.
- **Enforce time limits when nobody has the match open:**
  Games with a `turnTimeout` settle overdue matches whenever someone reads or acts on them. On the server, also call `await bame.matches.expireDue()` from a cron job or `setInterval`.
- **List active matches for a returning player:**
  `const matches = await bame.matches.list({ userId: 'alice', waitingForUserId: 'alice', status: 'active' });` (or `useMatchesList({ status: 'active' })` in React). Newest first; page with `limit` and `after: lastMatchOfThePreviousPage` (remote clients get 100 at most per call).
- **Subscribe to real-time in-game & native browser notifications:**
  `useNotifications({ browserNotifications: true, updateDocumentTitle: true })` in `@bame/react` (or `bame.matches.subscribeNotifications('alice', cb)`).
- **Guest Persistence & Auth Integration (`<BameProvider>` & `createBameHandler`):**
  - Omit `userId` on `<BameProvider bame={bame} persist="local">` to auto-generate and persist a guest ID in `localStorage`, or pass `userId={session.user.id}` and `profile={{ displayName, avatarUrl }}` from your Auth provider.
  - On the server, pass `createBameHandler(serverBame, { getUserId: async (req) => ... })` to verify cookies/JWTs and block player impersonation.
- **Spectators:** Pass `canSpectate: ({ userId, match }) => boolean` to `createBameHandler` (without it, only players can read a match). An allowed spectator opens `useMatch(game, matchId)` as usual and gets live `view({ playerId: null })` updates; `isMyTurn` and `isWaitingForMe` stay `false` and moves return `NOT_A_PLAYER`.
- **Replacing a player mid-match:** On the server, `await bame.matches.assignSeat({ matchId, playerId: 'alice', userId: 'bot-1' })` hands Alice's seat to another person or bot. It checks no permission and remote clients cannot call it, so put your own rule in front. Rules keep seeing the seat (`'alice'`); in UI code compare turns with `view.playerId`, not the user ID, and use `controllerOf(view, playerId)` from `@bame/core` for names and avatars.
- **Server push/email hooks (`createBame`):**
  `createBame({ games: [catan], hooks: { onMove: async (evt) => { ... }, onNotify: async (n) => { ... } } })` (alert `n.toUserIds ?? n.toPlayerIds`)

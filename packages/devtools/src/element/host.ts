import type { Game, Match, MatchView } from '@bame/core';
import type { MessageReference } from '@bame/core/patterns';
import type { Scenario } from '@bame/core/replay';

export type EditOutcome =
	| { ok: true }
	| { ok: false; code: string; params?: Record<string, unknown> };

/** Per-seat details the host knows and the match view does not. */
export interface DevtoolsSeat {
	name?: string;
	/** Seat is driven by a bot on this client. */
	bot?: boolean;
	/** Image URL or a short glyph. */
	avatar?: string;
}

// biome-ignore lint/suspicious/noExplicitAny: any game
export type AnyGame = Game<any, any, any, any>;

export interface DevtoolsScenario {
	id: string;
	label: string;
	// biome-ignore lint/suspicious/noExplicitAny: any game
	scenario: Scenario<any, any, any, any>;
}

/**
 * What the game gives the devtools. Every capability is optional except
 * `view`: tabs only render when the capability they need exists.
 */
export interface DevtoolsHost {
	/** Short context label for the header (e.g. `'local'`, `'online'`). */
	label?: string;
	view: {
		get(): MatchView<unknown> | null;
		subscribe(listener: () => void): () => void;
		/** Seat the host renders the match for. */
		playerId(): string | null;
		setPlayerId?(id: string): void;
		seat?(id: string): DevtoolsSeat | undefined;
	};
	/** A `createSandboxGame` game and its `sandboxEdit` move for the viewer. */
	sandbox?: {
		game: object;
		edit(id: string, payload?: unknown): Promise<EditOutcome>;
	};
	/** Full matches (seed + history): timeline, fork, import, scenarios. */
	history?: {
		game: AnyGame;
		getMatch(): Promise<Match | null>;
		/** Replace the match (fork, import, scenario). */
		loadMatch(match: Match): Promise<void>;
	};
	/** The runtime is wrapped with `withNetworkSimulation`. */
	network?: true;
	/** Authored match scenarios for the current seats (loaded through `history.loadMatch`). */
	scenarios?(players: readonly string[]): readonly DevtoolsScenario[];
	/** Resolve action/option labels and error codes; falls back to the key. */
	translate?(label: string | MessageReference): string;
}

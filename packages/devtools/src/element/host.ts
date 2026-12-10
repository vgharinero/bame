import type { Game, MatchView } from '@bame/core';
import type { MessageCatalogs, Translate } from '@bame/core/patterns';
import type { Scenario } from '@bame/core/replay';
import type { DevtoolsHistory } from '../history.js';
import type { LabDefinition } from '../lab.js';

/** Result of a sandbox edit; a bame move result (`{ ok, code, error }`) fits as is. */
export type EditResult =
	| { ok: true }
	| {
			ok: false;
			code?: string;
			error?: string;
			params?: Record<string, unknown>;
	  };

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

// biome-ignore lint/suspicious/noExplicitAny: any game
export type AnyScenario = Scenario<any, any, any, any>;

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
		edit(id: string, payload?: unknown): Promise<EditResult>;
	};
	/** Full matches (seed + history): timeline, fork, import, scenarios. See `runtimeHistory`. */
	history?: DevtoolsHistory;
	/** The runtime is wrapped with `withNetworkSimulation`. */
	network?: true;
	/** Authored match scenarios for the current seats (loaded through `history.loadMatch`). */
	scenarios?(players: readonly string[]): readonly AnyScenario[];
	/** Declarative UI Lab previews rendered and managed natively inside the panel. */
	lab?: LabDefinition;
	/**
	 * Resolve player-facing text: sandbox labels and choices, scenarios, and
	 * error codes as `{ ns: 'errors', key: CODE, params }`. Return `undefined`
	 * when there is no translation; the panel then tries its bundled catalogs
	 * (`devtoolsMessages`, `sandboxMessages`, `messages`) and finally the key
	 * (error codes: a humanized code). `{ playerId }` parameters arrive as seat
	 * names already.
	 */
	translate?: Translate;
	/** Language of the panel and of the bundled catalogs (default `'en'`, also the fallback). */
	locale?: string;
	/**
	 * Extra languages or overrides for the bundled catalogs, by locale and
	 * namespace: `devtools` (panel text, see `DevtoolsMessageKey`), `sandbox`
	 * and `errors` (see `sandboxMessages`).
	 */
	messages?: MessageCatalogs;
}

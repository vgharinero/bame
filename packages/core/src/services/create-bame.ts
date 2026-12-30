import type { Game } from '../engine/index.js';
import {
	memoryRealtime,
	memoryStorage,
	type Realtime,
	type Storage,
} from '../store/index.js';
import { bestEffort, type ErrorReporter } from './errors.js';
import { createLobbiesService } from './lobbies.js';
import { type BameHooks, createMatchesService } from './matches.js';
import { createPresenceService } from './presence.js';
import { createProfilesService } from './profiles.js';

export interface CreateBameOptions {
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous game registry
	games: readonly Game<any, any, any, any>[];
	storage?: Storage;
	realtime?: Realtime;
	/**
	 * Optional server lifecycle hooks for multi-day async notifications,
	 * push alerts, emails, or analytics.
	 */
	hooks?: BameHooks;
	onError?: ErrorReporter;
	/**
	 * Enables `matches.load(match)` / `matches.getFull(id)` for dev tooling
	 * (devtools timelines, scenarios, fork/import). Never enable on servers:
	 * it exposes seeds and full histories and lets callers overwrite matches.
	 */
	allowMatchLoad?: boolean;
}

export const createBame = (options: CreateBameOptions) => {
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous game registry
	const gameMap = new Map<string, Game<any, any, any, any>>();
	for (const game of options.games) {
		if (gameMap.has(game.name)) {
			throw new Error(`Duplicate game registration for "${game.name}"`);
		}
		gameMap.set(game.name, game);
	}

	const storage = options.storage ?? memoryStorage();
	const transport = options.realtime ?? memoryRealtime();
	const realtime: Realtime = {
		subscribe: transport.subscribe.bind(transport),
		publish: (channel, message) =>
			bestEffort(
				() => transport.publish(channel, message),
				{ operation: 'realtime.publish' },
				options.onError,
			),
	};
	const profiles = createProfilesService(storage, realtime, options.onError);
	const presence = createPresenceService(realtime, options.onError);

	return {
		games: gameMap,
		onError: options.onError,
		storage,
		realtime,
		profiles,
		presence,
		lobbies: createLobbiesService(gameMap, storage, realtime, options.onError),
		matches: createMatchesService(
			gameMap,
			storage,
			realtime,
			options.hooks,
			options.onError,
			{ allowMatchLoad: options.allowMatchLoad },
		),
	};
};

export type BameInstance = ReturnType<typeof createBame>;

/**
 * Runtime interface shared by both in-process `createBame()` and remote
 * `createBameClient()`, allowing `@bame/react` and `@bame/console`
 * to work identically in local or authoritative-server modes.
 */
// Shared runtime deliberately excludes server maintenance and raw storage access.
export interface BameRuntime {
	lobbies: Omit<BameInstance['lobbies'], 'start'> & {
		start(
			input: import('./lobbies.js').StartLobbyInput,
		): Promise<
			| import('../engine/types.js').MatchView
			| import('../engine/types.js').Match
		>;
	};
	/**
	 * `load`/`getFull` are local dev tooling only (`allowMatchLoad`);
	 * `expireDue` and `assignSeat` are for the server's own code.
	 */
	matches: Omit<
		BameInstance['matches'],
		'load' | 'getFull' | 'expireDue' | 'assignSeat'
	> &
		Partial<Pick<BameInstance['matches'], 'load' | 'getFull'>>;
	profiles: Pick<
		BameInstance['profiles'],
		'ensure' | 'get' | 'list' | 'update' | 'subscribe'
	>;
	presence: BameInstance['presence'];
}

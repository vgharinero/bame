import { BameError } from '../engine/errors.js';
import {
	createMatch,
	type Game,
	type Match,
	type MoveMap,
	normalizePlayers,
	viewFor,
} from '../engine/index.js';
import {
	assertJson,
	type Realtime,
	type Storage,
	type StorageOperation,
	type SubscriptionOptions,
	type Unsubscribe,
} from '../store/index.js';
import { retryOnConflict } from './conflicts.js';
import type { ErrorReporter } from './errors.js';
import type { Profile } from './profiles.js';
import { publishSpectatorView } from './spectators.js';

const JOIN_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Generate a 6-character unambiguous alphanumeric join code using Web CSPRNG.
 */
export const generateJoinCode = (length = 6): string => {
	const bytes = new Uint32Array(length);
	globalThis.crypto.getRandomValues(bytes);
	let code = '';
	for (let i = 0; i < length; i++) {
		code += JOIN_CODE_ALPHABET[bytes[i] % JOIN_CODE_ALPHABET.length];
	}
	return code;
};

export type LobbyStatus = 'open' | 'started' | 'closed';

export interface LobbyMember {
	userId: string;
	ready: boolean;
	joinedAt: number;
}

export interface Lobby<TConfig = unknown> {
	id: string;
	version: number;
	game: string;
	hostId: string;
	status: LobbyStatus;
	isPublic: boolean;
	code: string | null;
	minPlayers: number;
	maxPlayers: number;
	config: TConfig;
	members: LobbyMember[];
	matchId?: string;
	createdAt: number;
	updatedAt: number;
}

/** `true` when `userId` is a member of `lobby`. */
export const isLobbyMember = (
	lobby: Pick<Lobby, 'members'>,
	userId: string | null | undefined,
): boolean => userId != null && lobby.members.some((m) => m.userId === userId);

/** Invitation metadata excludes configuration, readiness, timestamps, stats, and match state. */
export interface LobbyPreview {
	game: string;
	code: string;
	hostId: string;
	minPlayers: number;
	maxPlayers: number;
	members: { userId: string; displayName: string; avatarUrl: string | null }[];
}

export interface CreateLobbyInput<TConfig = unknown> {
	userId: string;
	game: string;
	config?: TConfig;
	isPrivate?: boolean;
	/** Default ready state for joining players (default: true for zero-friction start) */
	readyByDefault?: boolean;
}

export interface JoinLobbyInput {
	userId: string;
	lobbyId: string;
	readyByDefault?: boolean;
}

export interface JoinLobbyByCodeInput {
	userId: string;
	code: string;
	readyByDefault?: boolean;
}

export interface SetReadyInput {
	userId: string;
	lobbyId: string;
	ready: boolean;
}

export interface LeaveLobbyInput {
	userId: string;
	lobbyId: string;
}

/** Host-only closure keeps match history and broadcasts a terminal lobby snapshot. */
export interface CloseLobbyInput extends LeaveLobbyInput {}

/** Host-only eviction removes another waiting player from an open lobby. */
export interface KickLobbyInput extends LeaveLobbyInput {
	targetUserId: string;
}

/** The completed match ID makes retries safe across subsequent rounds. */
export interface RematchLobbyInput extends LeaveLobbyInput {
	matchId: string;
}

/** Host-only config update on an open lobby. */
export interface UpdateLobbyConfigInput<TConfig = unknown>
	extends LeaveLobbyInput {
	config?: TConfig;
}

export interface StartLobbyInput {
	userId: string;
	lobbyId: string;
	seed?: string;
}

export const lobbyChannel = (lobbyId: string) =>
	`lobby:${encodeURIComponent(lobbyId)}`;
export const matchPlayerChannel = (matchId: string, userId: string) =>
	`match:${encodeURIComponent(matchId)}:player:${encodeURIComponent(userId)}`;

/**
 * Host a lobby as `players[0]`, seat everyone else, and start it: the whole
 * table in one call (local hot-seat play, CLIs, smoke tests). Works with the
 * in-process service and the network client alike.
 */
export async function startLobbyMatch<TStarted>(
	lobbies: {
		create(input: CreateLobbyInput): Promise<{ id: string }>;
		join(input: JoinLobbyInput): Promise<unknown>;
		start(input: StartLobbyInput): Promise<TStarted>;
	},
	input: {
		game: string;
		players: readonly string[];
		config?: unknown;
		seed?: string;
	},
): Promise<TStarted> {
	const [host, ...guests] = input.players;
	if (!host) throw new Error('At least one player is required');
	const lobby = await lobbies.create({
		userId: host,
		game: input.game,
		config: input.config,
	});
	for (const userId of guests)
		await lobbies.join({ userId, lobbyId: lobby.id });
	return lobbies.start({ userId: host, lobbyId: lobby.id, seed: input.seed });
}

export const createLobbiesService = (
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous game registry
	games: Map<string, Game<any, any, any, any>>,
	storage: Storage,
	realtime: Realtime,
	onError?: ErrorReporter,
) => {
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous game registry
	const requireGame = (name: string): Game<any, any, any, any> => {
		const game = games.get(name);
		if (!game) {
			throw new Error(`Unknown game "${name}"`);
		}
		return game;
	};

	const resolvePlayerBounds = (
		// biome-ignore lint/suspicious/noExplicitAny: heterogeneous game registry
		game: Game<any, any, any, any>,
		config: unknown,
	) => {
		const custom = game.playerBounds?.(config);
		if (!custom) {
			return { minPlayers: game.minPlayers, maxPlayers: game.maxPlayers };
		}
		const resolved = normalizePlayers(custom);
		const minPlayers = Math.max(
			game.minPlayers,
			Math.min(game.maxPlayers, resolved.minPlayers),
		);
		const maxPlayers = Math.max(
			minPlayers,
			Math.min(game.maxPlayers, resolved.maxPlayers),
		);
		return { minPlayers, maxPlayers };
	};

	const generateUniqueCode = async (): Promise<string> => {
		for (let attempt = 0; attempt < 10; attempt++) {
			const code = generateJoinCode();
			const existing = await storage.find<Lobby>('lobbies', { code });
			if (existing.length === 0) {
				return code;
			}
		}
		throw new BameError({
			code: 'JOIN_CODE_UNAVAILABLE',
			message: 'Failed to generate a unique lobby join code',
		});
	};

	const load = async (lobbyId: string): Promise<Lobby> => {
		const lobby = await storage.get<Lobby>('lobbies', lobbyId);
		if (!lobby)
			throw new BameError({
				code: 'LOBBY_NOT_FOUND',
				message: 'Lobby not found',
			});
		return lobby;
	};

	const loadAsHost = async (
		input: { lobbyId: string; userId: string },
		message?: string,
	): Promise<Lobby> => {
		const lobby = await load(input.lobbyId);
		if (lobby.hostId !== input.userId)
			throw new BameError({ code: 'LOBBY_HOST_REQUIRED', message });
		return lobby;
	};

	/** Versioned write of `next` over `previous` (plus any extra operations), then broadcast. */
	const save = async (
		previous: Lobby,
		next: Omit<Lobby, 'version' | 'updatedAt'>,
		extra: StorageOperation[] = [],
	): Promise<Lobby> => {
		const updated: Lobby = {
			...next,
			version: previous.version + 1,
			updatedAt: Date.now(),
		};
		await storage.commit([
			{
				type: 'update',
				collection: 'lobbies',
				doc: updated,
				expectedVersion: previous.version,
			},
			...extra,
		]);
		await realtime.publish(lobbyChannel(updated.id), updated);
		return updated;
	};

	const addMember = (
		lobby: Lobby,
		input: { userId: string; readyByDefault?: boolean },
	): Promise<Lobby> | Lobby => {
		if (lobby.status !== 'open')
			throw new BameError({
				code: 'LOBBY_CLOSED',
				message: 'Lobby is no longer open',
			});
		if (isLobbyMember(lobby, input.userId)) return lobby;
		if (lobby.members.length >= lobby.maxPlayers)
			throw new BameError({ code: 'LOBBY_FULL', message: 'Lobby is full' });
		return save(lobby, {
			...lobby,
			members: [
				...lobby.members,
				{
					userId: input.userId,
					ready: input.readyByDefault ?? true,
					joinedAt: Date.now(),
				},
			],
		});
	};

	return {
		async create<TConfig = unknown>(
			input: CreateLobbyInput<TConfig>,
		): Promise<Lobby<TConfig>> {
			const game = requireGame(input.game);
			const isPublic = !input.isPrivate;
			assertJson(input.config, 'config');
			const configError = game.validateConfig?.(input.config);
			if (configError)
				throw typeof configError === 'string'
					? new Error(configError)
					: new BameError(configError);
			const code = input.isPrivate ? await generateUniqueCode() : null;
			const now = Date.now();
			const ready = input.readyByDefault ?? true;
			const { minPlayers, maxPlayers } = resolvePlayerBounds(
				game,
				input.config,
			);

			const lobby: Lobby<TConfig> = {
				id: globalThis.crypto.randomUUID(),
				version: 1,
				game: game.name,
				hostId: input.userId,
				status: 'open',
				isPublic,
				code,
				minPlayers,
				maxPlayers,
				config: (input.config ?? undefined) as TConfig,
				members: [
					{
						userId: input.userId,
						ready,
						joinedAt: now,
					},
				],
				createdAt: now,
				updatedAt: now,
			};

			await storage.create('lobbies', lobby);
			await realtime.publish(lobbyChannel(lobby.id), lobby);
			return lobby;
		},

		async previewByCode(code: string): Promise<LobbyPreview | null> {
			const matches = await storage.find<Lobby>('lobbies', {
				code: code.trim().toUpperCase(),
				status: 'open',
			});
			if (matches.length !== 1) return null;
			const lobby = matches[0];
			const members = await Promise.all(
				lobby.members.map(async ({ userId }) => {
					const profile = await storage.get<Profile>('profiles', userId);
					return {
						userId,
						displayName: profile?.displayName ?? userId,
						avatarUrl: profile?.avatarUrl ?? null,
					};
				}),
			);
			return {
				game: lobby.game,
				code: lobby.code!,
				hostId: lobby.hostId,
				minPlayers: lobby.minPlayers,
				maxPlayers: lobby.maxPlayers,
				members,
			};
		},

		async get<TConfig = unknown>(
			lobbyId: string,
			userId?: string,
		): Promise<Lobby<TConfig> | null> {
			const lobby = await storage.get<Lobby<TConfig>>('lobbies', lobbyId);
			if (!lobby) return null;

			if (!lobby.isPublic) {
				const isMember = isLobbyMember(lobby, userId);
				if (!isMember) {
					throw new BameError({
						code: 'FORBIDDEN',
						message: 'You do not have permission to view this private lobby',
					});
				}
			}

			return lobby;
		},

		async list(gameName?: string): Promise<Lobby[]> {
			const filter: Partial<Lobby> = {
				status: 'open',
				isPublic: true,
				...(gameName ? { game: gameName } : {}),
			};
			return storage.find<Lobby>('lobbies', filter);
		},

		join: (input: JoinLobbyInput): Promise<Lobby> =>
			retryOnConflict(async () => {
				const lobby = await load(input.lobbyId);
				if (!lobby.isPublic)
					throw new BameError({
						code: 'JOIN_CODE_REQUIRED',
						message: 'Private lobbies can only be joined with a join code',
					});
				return addMember(lobby, input);
			}, 'Failed to join lobby due to concurrent updates'),

		joinByCode: (input: JoinLobbyByCodeInput): Promise<Lobby> =>
			retryOnConflict(async () => {
				const matches = await storage.find<Lobby>('lobbies', {
					code: input.code.trim().toUpperCase(),
				});
				if (matches.length > 1)
					throw new BameError({
						code: 'AMBIGUOUS_JOIN_CODE',
						message: 'Ambiguous join code; recreate the lobby',
					});
				if (!matches[0])
					throw new BameError({
						code: 'LOBBY_NOT_FOUND',
						message: 'Lobby not found for code',
					});
				return addMember(matches[0], input);
			}, 'Failed to join lobby due to concurrent updates'),

		setReady: (input: SetReadyInput): Promise<Lobby> =>
			retryOnConflict(async () => {
				const lobby = await load(input.lobbyId);
				if (lobby.status !== 'open')
					throw new BameError({
						code: 'LOBBY_STARTED',
						message: 'Cannot change ready state after lobby has started',
					});
				if (!isLobbyMember(lobby, input.userId))
					throw new BameError({
						code: 'NOT_A_MEMBER',
						message: 'You are not a member of this lobby',
					});
				return save(lobby, {
					...lobby,
					members: lobby.members.map((m) =>
						m.userId === input.userId ? { ...m, ready: input.ready } : m,
					),
				});
			}, 'Failed to update ready state due to concurrent updates'),

		leave: (input: LeaveLobbyInput): Promise<Lobby | null> =>
			retryOnConflict(async () => {
				const lobby = await storage.get<Lobby>('lobbies', input.lobbyId);
				if (!lobby) return null;
				const remaining = lobby.members.filter(
					(m) => m.userId !== input.userId,
				);
				if (remaining.length === lobby.members.length) return lobby;
				if (remaining.length === 0) {
					await storage.commit([
						{
							type: 'delete',
							collection: 'lobbies',
							id: lobby.id,
							expectedVersion: lobby.version,
						},
					]);
					return null;
				}
				return save(lobby, {
					...lobby,
					hostId:
						lobby.hostId === input.userId ? remaining[0].userId : lobby.hostId,
					members: remaining,
				});
			}, 'Failed to leave lobby due to concurrent updates'),

		/** Host-only eviction removes another waiting player from an open lobby. */
		kick: (input: KickLobbyInput): Promise<Lobby> =>
			retryOnConflict(async () => {
				const lobby = await loadAsHost(input);
				if (lobby.status === 'closed')
					throw new BameError({ code: 'LOBBY_CLOSED' });
				if (lobby.status !== 'open')
					throw new BameError({ code: 'MATCH_ACTIVE' });
				if (input.targetUserId === lobby.hostId)
					throw new BameError({ code: 'CANNOT_KICK_HOST' });
				const remaining = lobby.members.filter(
					(m) => m.userId !== input.targetUserId,
				);
				if (remaining.length === lobby.members.length) return lobby;
				return save(lobby, { ...lobby, members: remaining });
			}),

		/** Host-only config update on an open lobby; recomputes player bounds. */
		updateConfig: <TConfig = unknown>(
			input: UpdateLobbyConfigInput<TConfig>,
		): Promise<Lobby<TConfig>> =>
			retryOnConflict(async () => {
				const lobby = await loadAsHost(input);
				if (lobby.status === 'closed')
					throw new BameError({ code: 'LOBBY_CLOSED' });
				if (lobby.status !== 'open')
					throw new BameError({ code: 'LOBBY_STARTED' });
				const game = requireGame(lobby.game);
				assertJson(input.config, 'config');
				const configError = game.validateConfig?.(input.config);
				if (configError)
					throw typeof configError === 'string'
						? new Error(configError)
						: new BameError(configError);
				const { minPlayers, maxPlayers } = resolvePlayerBounds(
					game,
					input.config,
				);
				if (lobby.members.length > maxPlayers)
					throw new BameError({
						code: 'TOO_MANY_PLAYERS',
						message: `Lobby exceeds maximum players (${maxPlayers})`,
						params: { max: maxPlayers, current: lobby.members.length },
					});
				return save(lobby, {
					...lobby,
					config: (input.config ?? undefined) as TConfig,
					minPlayers,
					maxPlayers,
				}) as Promise<Lobby<TConfig>>;
			}),

		/** Close the room for every member; leaving alone still transfers ownership. */
		close: (input: CloseLobbyInput): Promise<Lobby> =>
			retryOnConflict(async () => {
				const lobby = await loadAsHost(input);
				if (lobby.status === 'closed') return lobby;
				return save(lobby, { ...lobby, status: 'closed' });
			}),

		/**
		 * Reopen a completed round with the same members, readiness, code, and
		 * config. Someone who took over a seat only during the match is not one.
		 */
		rematch: (input: RematchLobbyInput): Promise<Lobby> =>
			retryOnConflict(async () => {
				const lobby = await loadAsHost(input);
				if (lobby.status === 'closed')
					throw new BameError({ code: 'LOBBY_CLOSED' });
				const previous = await storage.get<Match>('matches', input.matchId);
				if (!previous || (previous.lobbyId ?? previous.id) !== lobby.id)
					throw new BameError({ code: 'LOBBY_MATCH_MISMATCH' });
				if (previous.status !== 'finished')
					throw new BameError({ code: 'MATCH_ACTIVE' });
				// A repeated request after reopening must not start another round.
				if (lobby.status === 'open' && !lobby.matchId) return lobby;
				if (lobby.matchId !== input.matchId)
					throw new BameError({ code: 'LOBBY_MATCH_MISMATCH' });
				const { matchId: _completedMatchId, ...room } = lobby;
				return save(lobby, { ...room, status: 'open' });
			}),

		start: (input: StartLobbyInput): Promise<Match> =>
			retryOnConflict(async () => {
				const lobby = await loadAsHost(
					input,
					'Only the lobby host can start the match',
				);
				if (lobby.status === 'closed')
					throw new BameError({ code: 'LOBBY_CLOSED' });
				// Idempotent: if already started and match exists, return existing match
				if (lobby.status === 'started' && lobby.matchId) {
					const existing = await storage.get<Match>('matches', lobby.matchId);
					if (existing) return existing;
				}
				if (lobby.members.length < lobby.minPlayers)
					throw new BameError({
						code: 'NOT_ENOUGH_PLAYERS',
						message: `Need at least ${lobby.minPlayers} players to start (currently ${lobby.members.length})`,
						params: { min: lobby.minPlayers, current: lobby.members.length },
					});
				if (lobby.members.length > lobby.maxPlayers)
					throw new BameError({
						code: 'TOO_MANY_PLAYERS',
						message: `Lobby exceeds maximum players (${lobby.maxPlayers})`,
						params: { max: lobby.maxPlayers, current: lobby.members.length },
					});
				if (!lobby.members.every((m) => m.ready))
					throw new BameError({
						code: 'PLAYERS_NOT_READY',
						message: 'Not all players are ready',
					});

				const game = requireGame(lobby.game);
				const matchId = (await storage.get<Match>('matches', lobby.id))
					? globalThis.crypto.randomUUID()
					: lobby.id;
				const match = createMatch(
					game as Game<unknown, MoveMap<unknown>, unknown, unknown>,
					{
						id: matchId,
						players: lobby.members.map((m) => m.userId),
						config: lobby.config,
						seed: input.seed,
					},
				);
				match.lobbyId = lobby.id;

				// The lobby CAS and match creation commit together, so concurrent starts cannot both succeed.
				await save(lobby, { ...lobby, status: 'started', matchId: match.id }, [
					{ type: 'create', collection: 'matches', doc: match },
				]);
				for (const player of match.players)
					await realtime.publish(matchPlayerChannel(match.id, player.id), {
						version: match.version,
						view: viewFor(game, match, player.id),
					});
				await publishSpectatorView(game, match, realtime, onError);
				return match;
			}, 'Concurrent lobby start'),

		subscribe(
			lobbyId: string,
			callback: (lobby: Lobby) => void | Promise<void>,
			options?: SubscriptionOptions,
		): Unsubscribe {
			return realtime.subscribe<Lobby>(
				lobbyChannel(lobbyId),
				callback,
				options,
			);
		},
	};
};

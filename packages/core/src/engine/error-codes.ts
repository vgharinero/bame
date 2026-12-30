import type { MessageCatalogs } from '../patterns/messages.js';

export const ENGINE_ERROR_CODES = {
	MATCH_FINISHED: 'MATCH_FINISHED',
	GAME_OVER: 'GAME_OVER',
	NOT_A_PLAYER: 'NOT_A_PLAYER',
	INCOMPATIBLE_RULES: 'INCOMPATIBLE_RULES',
	UNKNOWN_MOVE: 'UNKNOWN_MOVE',
	NOT_YOUR_TURN: 'NOT_YOUR_TURN',
	INVALID_ARGUMENTS: 'INVALID_ARGUMENTS',
	UNKNOWN_PLAYER: 'UNKNOWN_PLAYER',
	PLAYER_ELIMINATED: 'PLAYER_ELIMINATED',
	ALREADY_SEATED: 'ALREADY_SEATED',
	MOVE_DENIED: 'MOVE_DENIED',
	UNDO_DISABLED: 'UNDO_DISABLED',
	NOTHING_TO_UNDO: 'NOTHING_TO_UNDO',
	UNDO_FORBIDDEN: 'UNDO_FORBIDDEN',
	INVALID_CONFIG: 'INVALID_CONFIG',
	SETTING_REQUIRES_NEW_MATCH: 'SETTING_REQUIRES_NEW_MATCH',
} as const;

export const LOBBY_ERROR_CODES = {
	LOBBY_NOT_FOUND: 'LOBBY_NOT_FOUND',
	LOBBY_CLOSED: 'LOBBY_CLOSED',
	LOBBY_FULL: 'LOBBY_FULL',
	LOBBY_STARTED: 'LOBBY_STARTED',
	LOBBY_HOST_REQUIRED: 'LOBBY_HOST_REQUIRED',
	NOT_A_MEMBER: 'NOT_A_MEMBER',
	MATCH_ACTIVE: 'MATCH_ACTIVE',
	CANNOT_KICK_HOST: 'CANNOT_KICK_HOST',
	LOBBY_MATCH_MISMATCH: 'LOBBY_MATCH_MISMATCH',
	NOT_ENOUGH_PLAYERS: 'NOT_ENOUGH_PLAYERS',
	TOO_MANY_PLAYERS: 'TOO_MANY_PLAYERS',
	PLAYERS_NOT_READY: 'PLAYERS_NOT_READY',
	JOIN_CODE_REQUIRED: 'JOIN_CODE_REQUIRED',
	JOIN_CODE_UNAVAILABLE: 'JOIN_CODE_UNAVAILABLE',
	AMBIGUOUS_JOIN_CODE: 'AMBIGUOUS_JOIN_CODE',
	INVALID_SLOT_COUNT: 'INVALID_SLOT_COUNT',
	SLOTS_UNAVAILABLE: 'SLOTS_UNAVAILABLE',
} as const;

export const SERVICE_ERROR_CODES = {
	NOT_FOUND: 'NOT_FOUND',
	UNAUTHORIZED: 'UNAUTHORIZED',
	FORBIDDEN: 'FORBIDDEN',
	CONFLICT: 'CONFLICT',
	INVALID_REQUEST: 'INVALID_REQUEST',
	METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
	MATCH_LOAD_DISABLED: 'MATCH_LOAD_DISABLED',
	INTERNAL_ERROR: 'INTERNAL_ERROR',
	TRANSPORT_ERROR: 'TRANSPORT_ERROR',
	REQUEST_TIMEOUT: 'REQUEST_TIMEOUT',
	REQUEST_ABORTED: 'REQUEST_ABORTED',
} as const;

export const CLIENT_ERROR_CODES = {
	STALE_MATCH: 'STALE_MATCH',
	MATCH_NOT_ACTIVE: 'MATCH_NOT_ACTIVE',
	ACTION_IN_PROGRESS: 'ACTION_IN_PROGRESS',
} as const;

export const BAME_ERROR_CODES = {
	...ENGINE_ERROR_CODES,
	...LOBBY_ERROR_CODES,
	...SERVICE_ERROR_CODES,
	...CLIENT_ERROR_CODES,
} as const;

export type BameErrorCode =
	(typeof BAME_ERROR_CODES)[keyof typeof BAME_ERROR_CODES];

const errors: Record<BameErrorCode, string> = {
	MATCH_FINISHED: 'The match has already finished.',
	GAME_OVER: 'The match has already finished.',
	NOT_A_PLAYER: 'You are not a player in this match.',
	INCOMPATIBLE_RULES: 'Your match rules are out of date.',
	UNKNOWN_MOVE: 'Unknown action.',
	NOT_YOUR_TURN: 'It is not your turn.',
	INVALID_ARGUMENTS: 'The action arguments are invalid.',
	UNKNOWN_PLAYER: 'Unknown player.',
	PLAYER_ELIMINATED: 'That player has been eliminated.',
	ALREADY_SEATED: 'That person already has a seat in this match.',
	MOVE_DENIED: 'This action is not allowed right now.',
	UNDO_DISABLED: 'Undo is disabled for this match.',
	NOTHING_TO_UNDO: 'There is nothing to undo.',
	UNDO_FORBIDDEN: 'You cannot undo that action.',
	INVALID_CONFIG: 'The match configuration is invalid.',
	SETTING_REQUIRES_NEW_MATCH: 'This setting requires a new match.',
	LOBBY_NOT_FOUND: 'The lobby was not found.',
	LOBBY_CLOSED: 'The lobby is no longer available.',
	LOBBY_FULL: 'The lobby is full.',
	LOBBY_STARTED: 'The match has already started.',
	LOBBY_HOST_REQUIRED: 'Only the host can perform this action.',
	NOT_A_MEMBER: 'You are not a member of this lobby.',
	MATCH_ACTIVE: 'A match is currently active.',
	CANNOT_KICK_HOST: 'You cannot remove the host.',
	LOBBY_MATCH_MISMATCH: 'This lobby is linked to a different match.',
	NOT_ENOUGH_PLAYERS: 'There are not enough players to start.',
	TOO_MANY_PLAYERS: 'There are too many players for this lobby.',
	PLAYERS_NOT_READY: 'All players must be ready before starting.',
	JOIN_CODE_REQUIRED: 'A join code is required.',
	JOIN_CODE_UNAVAILABLE: 'Could not allocate a lobby join code.',
	AMBIGUOUS_JOIN_CODE: 'More than one lobby matches that code.',
	INVALID_SLOT_COUNT: 'Invalid player slot count.',
	SLOTS_UNAVAILABLE: 'Player slots are unavailable.',
	NOT_FOUND: 'The requested resource was not found.',
	UNAUTHORIZED: 'Authentication is required.',
	FORBIDDEN: 'You do not have permission to perform this action.',
	CONFLICT: 'The state has changed. Refresh and try again.',
	INVALID_REQUEST: 'The request is invalid.',
	METHOD_NOT_ALLOWED: 'Method not allowed.',
	MATCH_LOAD_DISABLED: 'Loading matches is disabled.',
	INTERNAL_ERROR: 'An internal error occurred.',
	TRANSPORT_ERROR: 'Could not connect to the server.',
	REQUEST_TIMEOUT: 'The request timed out.',
	REQUEST_ABORTED: 'The request was cancelled.',
	STALE_MATCH: 'Your match view is out of date. Syncing…',
	MATCH_NOT_ACTIVE: 'The match is not active.',
	ACTION_IN_PROGRESS: 'An action is already in progress.',
};

/** Built-in English catalog for all `@bame/core` and client error codes (`errors` namespace). */
export const bameErrorMessages = {
	en: { errors },
} satisfies MessageCatalogs;

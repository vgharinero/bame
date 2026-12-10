import type { MessageCatalogs, MessageReference } from '@bame/core/patterns';
import type { SANDBOX_ERROR_CODES } from './define.js';

/** English text for built-in actions (`sandbox` namespace) and sandbox error codes (`errors`). */
const sandbox = {
	'pause.label': 'Pause',
	'pause.description': 'Pause every seat that is not controlled.',
	'pause.paused': 'Paused',
	'control.label': 'Control seats',
	'control.players': 'Players',
	'takeTurn.label': 'Take turn',
	'takeTurn.description': 'End the current turn and hand it to a player.',
	'takeTurn.player': 'Player',
	'takeTurn.exclusive': 'Control only this seat',
	'takeTurn.control': 'Control this seat',
	'takeTurn.controlHint': 'Off: who plays each seat stays as it is.',
	'step.label': 'Step',
	'step.description': 'Let one paused seat make a single move.',
	'option.label': 'Set option',
	'option.key': 'Option',
	'option.value': 'Value',
	'configure.label': 'Configure',
} as const;

const errors: Record<
	(typeof SANDBOX_ERROR_CODES)[keyof typeof SANDBOX_ERROR_CODES],
	string
> = {
	SANDBOX_PAUSED: 'The game is paused.',
	SANDBOX_FORBIDDEN: 'You cannot edit this match.',
	SANDBOX_UNKNOWN_ACTION: 'Unknown edit.',
	SANDBOX_INVALID_PAYLOAD: 'Invalid edit.',
	SANDBOX_UNAVAILABLE: 'Not available now.',
};

export type SandboxMessageKey = keyof typeof sandbox;
export type SandboxErrorCode =
	(typeof SANDBOX_ERROR_CODES)[keyof typeof SANDBOX_ERROR_CODES];

/**
 * Text of `@bame/sandbox` itself, in English. Hosts merge it into their
 * catalogs and add other languages under the same `sandbox` / `errors` keys.
 */
export const sandboxMessages = {
	en: { sandbox, errors },
} satisfies MessageCatalogs;

/** Reference to a built-in sandbox message. */
export const sandboxText = (key: SandboxMessageKey): MessageReference => ({
	ns: 'sandbox',
	key,
});

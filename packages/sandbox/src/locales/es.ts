import type { MessageCatalogs } from '@bame/core/patterns';
import type { SandboxErrorCode, SandboxMessageKey } from '../messages.js';

const sandbox = {
	'pause.label': 'Pausar',
	'pause.description': 'Pausa todos los asientos que no controlas.',
	'pause.paused': 'En pausa',
	'control.label': 'Controlar asientos',
	'control.players': 'Jugadores',
	'takeTurn.label': 'Tomar el turno',
	'takeTurn.description': 'Termina el turno actual y se lo da a un jugador.',
	'takeTurn.player': 'Jugador',
	'takeTurn.exclusive': 'Controlar solo este asiento',
	'takeTurn.control': 'Controlar este asiento',
	'takeTurn.controlHint': 'Desactivado: quién juega cada asiento no cambia.',
	'step.label': 'Paso',
	'step.description': 'Deja que un asiento en pausa haga un solo movimiento.',
	'option.label': 'Cambiar opción',
	'option.key': 'Opción',
	'option.value': 'Valor',
	'configure.label': 'Configurar',
} as const satisfies Record<SandboxMessageKey, string>;

const errors = {
	SANDBOX_PAUSED: 'La partida está en pausa.',
	SANDBOX_FORBIDDEN: 'No puedes editar esta partida.',
	SANDBOX_UNKNOWN_ACTION: 'Edición desconocida.',
	SANDBOX_INVALID_PAYLOAD: 'Edición no válida.',
	SANDBOX_UNAVAILABLE: 'No disponible en este momento.',
} as const satisfies Record<SandboxErrorCode, string>;

/** Spanish text for `@bame/sandbox` (`sandbox` and `errors` namespaces). */
export const sandboxMessagesEs = {
	es: { sandbox, errors },
} satisfies MessageCatalogs;

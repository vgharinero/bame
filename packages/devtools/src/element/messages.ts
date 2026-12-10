import type {
	MessageCatalogDictionary,
	MessageCatalogs,
	MessageValue,
	Text,
} from '@bame/core/patterns';
import { isMessageReference } from '@bame/core/patterns';

/**
 * English text of the devtools panel (`devtools` namespace). Hosts add other
 * languages or override entries through `DevtoolsHost.messages`, e.g.
 * `{ es: { devtools: { 'tab.players': 'Jugadores', ... } } }`. Parameters are
 * `{name}` placeholders.
 */
const en = {
	'panel.label': 'Bame devtools',
	'panel.tabs': 'Devtools tabs',
	'panel.taller': 'Taller panel',
	'panel.shorter': 'Shorter panel',
	'panel.toggleHeight': 'Toggle panel height',
	'panel.minimizeTitle': 'Minimize (Shift+D)',
	'panel.minimize': 'Minimize devtools',
	'panel.dock': 'Dock to the side',
	'panel.undock': 'Float in a corner',
	'panel.resize': 'Resize panel',
	'panel.waitingMatch': 'Waiting for the match…',
	'tab.players': 'Players',
	'tab.edit': 'Edit',
	'tab.rules': 'Rules',
	'tab.states': 'States',
	'tab.history': 'History',
	'tab.inspect': 'Inspect',
	'tab.lab': 'UI Lab',
	'tab.network': 'Network',
	'tab.needsLive': 'Return to live to use this tab',
	'context.turn': 'Turn {number}',
	'context.waiting': 'Waiting for {seats}',
	'context.current': '{seat}',
	'status.finished': 'Finished',
	'pill.open': 'Open Bame devtools (Shift+D)',
	'pill.openTitle': 'Open devtools (Shift+D) — drag to move',
	'pill.paused': 'Bots paused',
	'pill.stepBudget': 'Step budget',
	'pill.step': 'step {count}',
	'pill.offline': 'Simulated offline',
	'pill.offlineBadge': 'offline',
	'pill.overrideOne': '1 active override — click to reset',
	'pill.overrides': '{count} active overrides — click to reset',
	'pill.resetOverrides': 'Reset {count} devtools overrides',
	'pause.title': 'Pause every seat a bot plays',
	'pause.pause': 'Pause bots',
	'pause.resume': 'Resume bots',
	'pause.paused': 'Bots paused',
	'pause.resumed': 'Bots resumed',
	'step.button': '1 action',
	'step.title': 'Let one paused seat make a single action',
	'step.queuedTitle': 'Waiting for the queued action to finish',
	'step.needsPause': 'Pause the bots first',
	'step.allowed': 'One action allowed',
	'bots.paused': 'Paused',
	'bots.activeOne': '1 bot active',
	'bots.activeMany': '{count} bots active',
	'bots.none': 'No bots',
	'bots.noBotsTitle': 'All seats are played by you',
	'pick.hint': '— click the board',
	'pick.done': 'Done',
	'pick.cancel': 'Cancel (Esc)',
	'pick.esc': 'Esc',
	'preview.label': 'Preview controls',
	'lab.settings': 'Settings',
	'lab.none': 'No previews available.',
	'scrub.label': 'Timeline scrubber',
	'scrub.previous': 'Previous step',
	'scrub.next': 'Next step',
	'scrub.pause': 'Pause playback',
	'scrub.play': 'Play',
	'scrub.step': 'Timeline step',
	'scrub.forkTitle': 'Replace the match with its history up to this step',
	'scrub.fork': 'Fork',
	'scrub.live': 'Live',
	'scrub.close': 'Close timeline',
	'scrub.mini': 'Pop out compact playback bar',
	'scrub.expand': 'Back to panel',
	'scrub.speed': 'Playback speed ({ms} ms)',
	'scrub.stepTag': '#{step}',
	'feedback.done': '{action}',
	'feedback.doneFor': '{action} · {player}',
	'error.invalidField': 'Invalid value: {field}',
	'players.seats': 'Seats',
	'players.seat': 'Seat',
	'players.playedBy': 'Played by',
	'players.actionsColumn': 'View & Turn',
	'players.botSeat': 'Bot',
	'players.humanSeat': 'Human',
	'players.bot': 'Bot',
	'players.you': 'You',
	'players.yours': 'Respond',
	'players.waiting': 'Waiting',
	'players.waitingTitle':
		'Waiting for {seat} to respond before the turn continues',
	'players.now': 'Now',
	'players.giveTurn': 'Give turn',
	'players.viewing': 'Viewing',
	'players.view': 'View',
	'players.followTurn': 'Follow my turns',
	'players.followTurnTitle':
		'Automatically switch view when another seat you play gets the turn',
	'players.allYou': 'All You',
	'players.allBot': 'All Bot',
	'players.whoPlays': 'Who plays {seat}',
	'players.nowYou': '{seat} is now played by you',
	'players.nowBot': '{seat} is now played by a bot',
	'players.viewSeat': 'View as {seat}',
	'players.giveTurnTitle': 'End the turn and give it to {seat}',
	'players.turnGiven': 'Turn given to {seat}',
	'edit.apply': 'Apply',
	'edit.pick': 'Pick',
	'edit.payload': '{action} payload',
	'edit.none': 'No edits for this match.',
	'edit.player': 'Apply to player',
	'edit.playerHint': 'default: current player',
	'edit.otherGroup': 'Other',
	'rules.sandbox': 'Sandbox rules',
	'rules.sandboxHint': 'Off by default: the game’s own rules',
	'rules.game': 'Game settings',
	'rules.general': 'General',
	'rules.set': 'Set',
	'states.scenarios': 'Match scenarios',
	'states.scenariosHint': 'Load replaces the current match',
	'states.replaceWith': 'Replace the match with “{scenario}”',
	'states.needsLocal': 'Needs a local match',
	'states.load': 'Load',
	'states.loaded': 'Loaded “{scenario}”',
	'states.none': 'No scenarios for this match.',
	'states.files': 'Save and load',
	'states.filesHint': 'Whole match as a JSON file',
	'states.export': 'Export',
	'states.importTitle': 'Replace the match with a saved one',
	'states.import': 'Import',
	'states.importedReplay': 'Imported (replayed from the log)',
	'states.importedRaw': 'Imported from raw state: {error}',
	'states.reset': 'Reset to start',
	'states.resetTitle': 'Reset the match to step #0 (same seed and seats)',
	'states.resetDone': 'Reset to start (#0)',
	'history.loading': 'Loading history…',
	'history.setup': 'setup',
	'history.now': 'now',
	'history.steps': 'Steps',
	'history.stepsHint': '{count} moves',
	'history.stepsTooltip': 'Click any step to preview the board and diff',
	'history.play': 'Play',
	'history.playTitle': 'Play back from the selected step (or the start)',
	'history.pause': 'Pause',
	'history.forkTitle':
		'Replace the match with its history up to the selected step',
	'history.fork': 'Fork here',
	'history.forked': 'Forked at #{step}',
	'history.checkTitle':
		'Replay the history twice and compare with the stored match',
	'history.check': 'Replay check',
	'history.replayOk': 'Replay consistent',
	'history.replayDiverged': 'Replay diverged at #{step}: {detail}',
	'history.diff': 'What changed #{from} → #{to}',
	'history.noChange': 'No state change',
	'history.moreDiffs': '… {count} more',
	'inspect.search': 'Search keys and values…',
	'inspect.searchLabel': 'Search state',
	'inspect.clearSearch': 'Clear search',
	'inspect.live': 'live',
	'inspect.step': 'step #{step}',
	'inspect.changed': 'Changed',
	'inspect.changedTitle': 'Show only paths changed in the last step',
	'inspect.collapse': 'Collapse',
	'inspect.collapseTitle': 'Collapse all branches back to state',
	'inspect.copyAll': 'Copy JSON',
	'inspect.copyAllTitle': 'Copy the shown match state as JSON',
	'inspect.copiedShort': 'Copied',
	'inspect.jumpToNode': 'Show in tree',
	'inspect.matches': '{count} matches',
	'inspect.copyPath': 'Copy path',
	'inspect.copyValue': 'Copy value',
	'inspect.copied': 'Copied {what}',
	'inspect.path': 'path',
	'inspect.value': 'value',
	'network.latency': 'Latency',
	'network.ms': '{ms} ms',
	'network.failNext': 'Fail next',
	'network.saves': 'saves',
	'network.offline': 'Offline',
	'network.presence': 'Presence',
	'network.presenceOf': 'Presence of {seat}',
	'network.real': 'real',
	'network.status.online': 'online',
	'network.status.away': 'away',
	'network.status.offline': 'offline',
	'network.reset': 'Reset network',
	'form.all': 'All to',
	'form.allTo': 'All to',
	'form.me': '(me)',
	'form.json': 'JSON',
	'form.fill': 'Fill',
	'form.fillTitle': 'Set every count to this value',
	'confirm.replace': 'Replace match?',
	'confirm.title': 'Click again to replace the current match',
} as const;

export type DevtoolsMessageKey = keyof typeof en;

/** The panel's own text, in English (the fallback for every other language). */
export const devtoolsMessages = {
	en: { devtools: en },
} satisfies MessageCatalogs;

/** Merge catalogs per locale and namespace; later sources win per key. */
export function mergeMessageCatalogs(
	...sources: (MessageCatalogs | undefined)[]
): MessageCatalogs {
	const out: MessageCatalogs = {};
	for (const source of sources)
		for (const [locale, namespaces] of Object.entries(source ?? {})) {
			out[locale] ??= {};
			const target = out[locale];
			for (const [ns, dictionary] of Object.entries(namespaces))
				target[ns] = {
					...target[ns],
					...dictionary,
				} as MessageCatalogDictionary;
		}
	return out;
}

/** Replace `{ playerId }` parameters (also nested) with seat names. */
export function nameSeats(text: Text, name: (id: string) => string): Text {
	if (!isMessageReference(text) || !text.params) return text;
	const value = (param: MessageValue): MessageValue => {
		if (Array.isArray(param)) return param.map(value);
		if (typeof param !== 'object' || param === null) return param;
		if ('playerId' in param) return name(param.playerId);
		return nameSeats(param, name) as MessageValue;
	};
	return {
		...text,
		params: Object.fromEntries(
			Object.entries(text.params).map(([k, v]) => [k, value(v)]),
		),
	};
}

/** `'INVALID_AMOUNT'` → `'Invalid amount'` (readable fallback for untranslated codes). */
export function humanizeCode(code: string): string {
	if (!/^[A-Z0-9_]+$/.test(code)) return code;
	const words = code.toLowerCase().split('_').filter(Boolean).join(' ');
	return words.charAt(0).toUpperCase() + words.slice(1);
}

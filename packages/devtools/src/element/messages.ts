/**
 * Panel strings with parameters, in one place so the i18n pass (Track 1H3)
 * can turn them into catalog entries. Plain labels stay inline in templates.
 */
export const MESSAGES = {
	done: (action: string) => `✓ ${action}`,
	doneFor: (action: string, player: string) => `✓ ${action} · ${player}`,
	viewingYou: (seat: string) => `Viewing ${seat} · you act as ${seat}`,
	viewingBot: (seat: string) =>
		`Viewing ${seat} · read-only (a bot plays this seat)`,
	viewingNobody: 'Nobody viewed',
	playedBy: (seat: string) => `Who plays ${seat}`,
	nowPlayedByYou: (seat: string) => `${seat} is now played by you`,
	nowPlayedByBot: (seat: string) => `${seat} is now played by a bot`,
	viewSeat: (seat: string) => `View as ${seat}`,
	giveTurn: (seat: string) => `End the turn and give it to ${seat}`,
	turnGiven: (seat: string) => `Turn given to ${seat}`,
	forked: (step: number) => `Forked at #${step}`,
	loaded: (scenario: string) => `Loaded “${scenario}”`,
	importedReplay: 'Imported (replayed from the log)',
	importedRaw: (error: string) => `Imported from raw state: ${error}`,
	replayOk: 'Replay consistent ✓',
	replayDiverged: (step: number, detail: string) =>
		`Replay diverged at #${step}: ${detail}`,
	diffTitle: (from: number, to: number) => `What changed #${from} → #${to}`,
	moreDiffs: (count: number) => `… ${count} more`,
	moves: (count: number) => `${count} moves`,
	stepBudget: (count: number) => `step budget ${count}`,
	copied: (what: string) => `Copied ${what}`,
	matches: (count: number) => `${count} matches`,
	invalidField: (field: string) => `Invalid value: ${field}`,
	unavailable: 'Not available now',
} as const;

/** `'INVALID_AMOUNT'` → `'Invalid amount'` (readable fallback for untranslated codes). */
export function humanizeCode(code: string): string {
	if (!/^[A-Z0-9_]+$/.test(code)) return code;
	const words = code.toLowerCase().split('_').filter(Boolean).join(' ');
	return words.charAt(0).toUpperCase() + words.slice(1);
}

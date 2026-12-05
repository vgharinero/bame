import { describe, expect, it } from 'vitest';
import {
	getElapsedTimeMs,
	getRemainingTimeMs,
	isInWarningThreshold,
	isTurnExpired,
	pauseTurnTimer,
	resumeTurnTimer,
	startTurnTimer,
	type TurnTimer,
	type TurnTimerConfig,
} from './turn-timer';

const limit: TurnTimerConfig = {
	maxTurnDurationMs: 10_000,
	warningThresholdMs: 3_000,
};
const unlimited: TurnTimerConfig = {
	maxTurnDurationMs: null,
	warningThresholdMs: 3_000,
};

describe('turn timer', () => {
	it('starts with no accumulated time', () => {
		expect(startTurnTimer(1000)).toEqual({
			turnStartedAt: 1000,
			accumulatedTimeMs: 0,
		});
	});

	it('elapsed time adds the active span to accumulated time; paused timers stop', () => {
		expect(getElapsedTimeMs({ turnStartedAt: 1000 }, 4000)).toBe(3000);
		expect(
			getElapsedTimeMs({ turnStartedAt: 1000, accumulatedTimeMs: 500 }, 4000),
		).toBe(3500);
		const paused: TurnTimer = {
			turnStartedAt: 1000,
			pausedAt: 2000,
			accumulatedTimeMs: 1000,
		};
		expect(getElapsedTimeMs(paused, 99_000)).toBe(1000);
	});

	it.each([
		// [elapsed, remaining, expired, warning]
		[0, 10_000, false, false],
		[6_999, 3_001, false, false],
		[7_000, 3_000, false, true],
		[9_999, 1, false, true],
		[10_000, 0, true, false],
		[15_000, 0, true, false],
	])(
		'after %ims: %ims left, expired=%s, warning=%s',
		(elapsed, remaining, expired, warning) => {
			const timer = startTurnTimer(1000);
			const now = 1000 + elapsed;
			expect(getRemainingTimeMs(timer, limit, now)).toBe(remaining);
			expect(isTurnExpired(timer, limit, now)).toBe(expired);
			expect(isInWarningThreshold(timer, limit, now)).toBe(warning);
		},
	);

	it('an unlimited turn never expires or warns', () => {
		const timer = startTurnTimer(0);
		expect(getRemainingTimeMs(timer, unlimited, 1e12)).toBeNull();
		expect(isTurnExpired(timer, unlimited, 1e12)).toBe(false);
		expect(isInWarningThreshold(timer, unlimited, 1e12)).toBe(false);
	});

	it('no warning without a threshold', () => {
		const timer = startTurnTimer(0);
		expect(
			isInWarningThreshold(timer, { maxTurnDurationMs: 10_000 }, 9_999),
		).toBe(false);
	});

	it('pause and resume are idempotent and return new objects', () => {
		const running = startTurnTimer(1000);
		const paused = pauseTurnTimer(running, 3000);
		expect(paused).not.toBe(running);
		expect(paused).toEqual({
			turnStartedAt: 1000,
			pausedAt: 3000,
			accumulatedTimeMs: 2000,
		});
		expect(pauseTurnTimer(paused, 5000)).toBe(paused);
		expect(resumeTurnTimer(running, 5000)).toBe(running);
		const resumed = resumeTurnTimer(paused, 8000);
		expect(resumed).toEqual({
			turnStartedAt: 8000,
			accumulatedTimeMs: 2000,
			pausedAt: undefined,
		});
		// A timer without accumulated time counts it as zero.
		expect(pauseTurnTimer({ turnStartedAt: 0 }, 400).accumulatedTimeMs).toBe(
			400,
		);
	});

	it('time while paused does not count toward expiry across cycles', () => {
		let timer = startTurnTimer(1000);
		timer = pauseTurnTimer(timer, 3000); // 2s
		timer = resumeTurnTimer(timer, 5000);
		timer = pauseTurnTimer(timer, 8000); // +3s
		timer = resumeTurnTimer(timer, 50_000);
		expect(getElapsedTimeMs(timer, 54_000)).toBe(9000); // +4s
		expect(isTurnExpired(timer, limit, 54_999)).toBe(false);
		expect(isTurnExpired(timer, limit, 55_000)).toBe(true);
	});
});

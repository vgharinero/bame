import { describe, expect, it } from 'vitest';
import { safeParseSchema } from './schema.js';
import {
	applyLiveSettings,
	booleanField,
	defineSettings,
	describeConfiguration,
	numberField,
	setting,
	targetField,
} from './settings.js';

describe('targetField', () => {
	it('validates a single target id and exposes target metadata', () => {
		const field = targetField('territory');
		expect(field).toMatchObject({ type: 'target', target: 'territory' });
		expect('multiple' in field).toBe(false);
		expect(safeParseSchema(field.schema, 'alaska')).toEqual({
			value: 'alaska',
		});
		expect(safeParseSchema(field.schema, '').issues).toBeDefined();
		expect(safeParseSchema(field.schema, 3).issues).toBeDefined();
		expect(safeParseSchema(field.schema, '__proto__').issues).toBeDefined();
	});

	it('validates distinct non-empty lists with multiple', () => {
		const field = targetField('hex', { multiple: true });
		expect(field).toMatchObject({
			type: 'target',
			target: 'hex',
			multiple: true,
		});
		expect(safeParseSchema(field.schema, ['a', 'b'])).toEqual({
			value: ['a', 'b'],
		});
		expect(safeParseSchema(field.schema, []).issues).toBeDefined();
		expect(safeParseSchema(field.schema, ['a', 'a']).issues).toBeDefined();
		expect(safeParseSchema(field.schema, ['a', 1]).issues?.[0].path).toEqual([
			1,
		]);
	});

	it('composes into settings and keeps its metadata', () => {
		const settings = defineSettings({
			capital: setting({
				label: 'Capital',
				default: 'alaska',
				...targetField('territory'),
			}),
		});
		expect(settings.fields.capital).toMatchObject({
			type: 'target',
			target: 'territory',
		});
		expect(describeConfiguration({ settings }).settings.capital).toMatchObject({
			target: 'territory',
			value: 'alaska',
		});
	});
});

describe('applyLiveSettings', () => {
	const settings = defineSettings({
		timer: setting({
			label: 'Timer',
			scope: 'live',
			default: 60,
			...numberField({ min: 10 }),
		}),
		hints: setting({
			label: 'Hints',
			scope: 'live',
			default: true,
			...booleanField(),
		}),
		board: setting({ label: 'Board', default: 5, ...numberField({ min: 3 }) }),
	});
	const current = settings.resolve();

	it('merges valid live changes', () => {
		expect(applyLiveSettings(settings, current, { timer: 30 })).toEqual({
			ok: true,
			value: { timer: 30, hints: true, board: 5 },
		});
	});

	it('rejects setup-only changes atomically but allows unchanged values', () => {
		expect(
			applyLiveSettings(settings, current, { timer: 30, board: 7 }),
		).toEqual({
			ok: false,
			error: {
				code: 'SETTING_REQUIRES_NEW_MATCH',
				message: 'Setting requires a new match: board',
				params: { key: 'board' },
			},
		});
		expect(
			applyLiveSettings(settings, current, { timer: 30, board: 5 }).ok,
		).toBe(true);
	});

	it('rejects invalid values and unknown keys', () => {
		expect(applyLiveSettings(settings, current, { timer: 1 })).toMatchObject({
			ok: false,
			error: {
				code: 'INVALID_CONFIG',
				params: { issues: [{ path: ['timer'] }] },
			},
		});
		expect(applyLiveSettings(settings, current, { nope: 1 })).toMatchObject({
			ok: false,
			error: { code: 'INVALID_CONFIG' },
		});
		expect(applyLiveSettings(settings, current, 'x')).toMatchObject({
			ok: false,
		});
	});
});

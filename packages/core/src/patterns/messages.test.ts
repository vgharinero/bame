import { describe, expect, it } from 'vitest';
import {
	createMessageLookup,
	createMessageResolver,
	isMessageReference,
	resolveMessage,
	toMessageReference,
} from './index.js';

describe('@bame/core/patterns messages', () => {
	it('normalizes and resolves nested MessageReferences, arrays, and playerId params', () => {
		expect(toMessageReference('base:ready')).toEqual({ key: 'base:ready' });
		expect(isMessageReference({ key: 'base:ready' })).toBe(true);
		expect(isMessageReference('base:ready')).toBe(false);

		const t = createMessageResolver(
			{
				en: {
					base: {
						traded: '{actor} traded {items} with {target}',
						wood: 'Wood',
						ore: 'Ore',
					},
					seafarers: {
						ship: { built: '{actor} built a ship' },
					},
				},
			},
			{
				locale: 'en',
				namespaces: ['base', 'seafarers'],
				playerName: (id) => (id === 'p1' ? 'Alice' : 'Bob'),
			},
		);

		expect(
			t({
				key: 'traded',
				params: {
					actor: { playerId: 'p1' },
					target: { playerId: 'p2' },
					items: [{ key: 'wood' }, { key: 'ore' }],
				},
			}),
		).toBe('Alice traded Wood, Ore with Bob');

		expect(
			t({
				key: 'seafarers:ship.built',
				params: { actor: { playerId: 'p1' } },
			}),
		).toBe('Alice built a ship');

		expect(
			resolveMessage(
				{ key: 'greeting', ns: 'custom', params: { who: { playerId: 'p1' } } },
				{
					playerName: (id) => `Player(${id})`,
					translate: (key, params, ns) => `${String(ns)}:${key}:${params.who}`,
				},
			),
		).toBe('custom:greeting:Player(p1)');
	});

	it('looks messages up with undefined for a missing top-level key', () => {
		const catalogs = {
			en: { app: { hello: 'Hello {name}', wood: 'Wood', same: 'same' } },
			es: { app: { hello: 'Hola {name}' } },
		};
		const lookup = createMessageLookup(catalogs, {
			locale: 'es',
			fallbackLocale: 'en',
			namespaces: ['app'],
		});
		expect(lookup({ key: 'hello', params: { name: 'Ana' } })).toBe('Hola Ana');
		expect(lookup('wood')).toBe('Wood');
		// A translation equal to its key is still a hit.
		expect(lookup('same')).toBe('same');
		expect(lookup('missing')).toBeUndefined();
		expect(lookup({ key: 'other:wood' })).toBeUndefined();
		// Nested misses render their key; only the top level decides.
		expect(lookup({ key: 'hello', params: { name: { key: 'nope' } } })).toBe(
			'Hola nope',
		);
		expect(
			createMessageResolver(catalogs, { locale: 'en', namespaces: ['app'] })(
				'app:missing',
			),
		).toBe('app:missing');
	});
});

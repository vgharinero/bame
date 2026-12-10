import { describe, expect, it } from 'vitest';
import {
	createMessageLookup,
	createMessageResolver,
	isMessageReference,
	mergeMessageCatalogs,
	normalizeLocale,
	resolveMessage,
	toMessageCatalogs,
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

	it('normalizes regional locales, preserves explicit ns with colons, and checks symmetric braces', () => {
		expect(normalizeLocale('es-MX')).toBe('es');
		expect(normalizeLocale('EN_gb')).toBe('en');

		const catalogs = {
			en: {
				app: {
					greeting: 'Hello {name} and {{friend}}',
					malformed: 'Broken {name}} and {{other}',
					'colon:key': 'Value with colon',
					'Error: plain': 'Plain string with colon',
					cards_one: '{count} card',
					cards_other: '{count} cards',
				},
			},
			es: {
				app: {
					greeting: 'Hola {name} y {{friend}}',
					cards_one: '{count} carta',
					cards_other: '{count} cartas',
				},
			},
		};

		const esMx = createMessageLookup(catalogs, {
			locale: 'es-MX',
			fallbackLocale: 'en',
			namespaces: ['app'],
		});
		expect(esMx({ key: 'greeting', params: { name: 'Ana', friend: 'Luis' } })).toBe(
			'Hola Ana y Luis',
		);
		expect(esMx({ key: 'cards', params: { count: 1 } })).toBe('1 carta');
		expect(esMx({ key: 'cards', params: { count: 3 } })).toBe('3 cartas');
		// Fallback to English when Spanish lacks the key, with explicit ns containing colon in key
		expect(esMx({ ns: 'app', key: 'colon:key' })).toBe('Value with colon');
		// Plain text with colon + space is not parsed as a namespace prefix
		expect(esMx('Error: plain')).toBe('Plain string with colon');
		// Asymmetric braces remain untouched
		expect(esMx({ key: 'malformed', params: { name: 'A', other: 'B' } })).toBe(
			'Broken {name}} and {{other}',
		);
		// Deduplicates when locale === fallbackLocale
		const enSame = createMessageLookup(catalogs, {
			locale: 'en',
			fallbackLocale: 'en',
			namespaces: ['app'],
		});
		expect(enSame('missing')).toBeUndefined();
	});

	it('deep-merges catalogs, transposes namespace-first catalogs, and supports formatList', () => {
		const merged = mergeMessageCatalogs(
			{
				en: {
					base: { nested: { a: 'A', b: 'B' }, plain: 'one' },
				},
			},
			{
				en: {
					base: { nested: { b: 'B2', c: 'C' } },
				},
			},
		);
		expect(merged.en.base).toEqual({
			nested: { a: 'A', b: 'B2', c: 'C' },
			plain: 'one',
		});

		const transposed = toMessageCatalogs({
			base: { en: { hello: 'Hello' }, es: { hello: 'Hola' } },
		});
		expect(transposed).toEqual({
			en: { base: { hello: 'Hello' } },
			es: { base: { hello: 'Hola' } },
		});

		const t = createMessageResolver(transposed, {
			locale: 'en',
			namespaces: ['base'],
			formatList: (items) => items.join(' & '),
		});
		expect(
			resolveMessage(
				{ key: 'list', params: { items: ['A', 'B'] } },
				{
					formatList: (items) => items.join(' & '),
					translate: (_k, p) => String(p.items),
				},
			),
		).toBe('A & B');
		expect(t('base:hello')).toBe('Hello');
	});
});

/** Language-independent message reference resolved at the UI/presentation boundary. */
export interface MessageReference {
	key: string;
	ns?: string;
	params?: Record<string, MessageValue>;
}

export type MessageValue =
	| string
	| number
	| MessageReference
	| {
			playerId: string;
	  }
	| MessageValue[];

export type Text = string | MessageReference;

export function isMessageReference(value: unknown): value is MessageReference {
	return (
		typeof value === 'object' &&
		value !== null &&
		!Array.isArray(value) &&
		'key' in value &&
		typeof (value as { key?: unknown }).key === 'string'
	);
}

/** Normalize a string key or `MessageReference` into a `MessageReference`. */
export function toMessageReference(value: Text): MessageReference {
	return typeof value === 'string' ? { key: value } : value;
}

export interface ResolveMessageOptions {
	translate: (
		key: string,
		params: Record<string, string | number>,
		ns?: string | readonly string[],
	) => string;
	params?: Record<string, MessageValue>;
	namespaces?: readonly string[];
	playerName?: (playerId: string) => string;
	formatList?: (items: readonly string[]) => string;
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const NAMESPACE_PREFIX_RE = /^[a-zA-Z0-9_-]+$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalize a language tag to its lowercase base subtag (e.g. `'es-MX'` → `'es'`).
 */
export function normalizeLocale(locale: string): string {
	const cleaned = locale.trim().replaceAll('_', '-').toLowerCase();
	if (!cleaned) return '';
	return cleaned.split('-')[0] ?? '';
}

function localeCandidates(locale: string, fallbackLocale?: string): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const push = (tag: string | undefined) => {
		if (!tag) return;
		const trimmed = tag.trim();
		if (!trimmed) return;
		const hyphenated = trimmed.replaceAll('_', '-');
		const lower = hyphenated.toLowerCase();
		const base = normalizeLocale(hyphenated);
		for (const candidate of [trimmed, hyphenated, lower, base]) {
			if (candidate && !seen.has(candidate)) {
				seen.add(candidate);
				out.push(candidate);
			}
		}
	};
	push(locale);
	push(fallbackLocale);
	return out;
}

function renderMessageValue(
	parameter: MessageValue,
	options: ResolveMessageOptions,
): string | number {
	if (Array.isArray(parameter)) {
		const rendered = parameter.map((item) =>
			String(renderMessageValue(item, options)),
		);
		return options.formatList
			? options.formatList(rendered)
			: rendered.join(', ');
	}
	if (typeof parameter !== 'object' || parameter === null) {
		return parameter;
	}
	if ('playerId' in parameter) {
		return options.playerName
			? options.playerName(parameter.playerId)
			: parameter.playerId;
	}
	return resolveMessage(parameter, {
		translate: options.translate,
		namespaces: options.namespaces,
		playerName: options.playerName,
		formatList: options.formatList,
	});
}

function resolveMessageParams(
	rawParams: Record<string, MessageValue> | undefined,
	options: ResolveMessageOptions,
): Record<string, string | number> {
	const resolvedParams: Record<string, string | number> = {};
	if (!rawParams) return resolvedParams;
	for (const [key, parameter] of Object.entries(rawParams)) {
		resolvedParams[key] = renderMessageValue(parameter, options);
	}
	return resolvedParams;
}

/**
 * Recursively resolve nested `MessageReference`s, arrays, and `{ playerId }`
 * parameters, delegating final string lookup to `options.translate`.
 */
export function resolveMessage(
	value: Text,
	options: ResolveMessageOptions,
): string {
	const message = toMessageReference(value);
	const mergedParams = { ...message.params, ...options.params };
	const resolvedParams = resolveMessageParams(mergedParams, options);
	return options.translate(
		message.key,
		resolvedParams,
		message.ns ?? options.namespaces,
	);
}

export type MessageCatalogNode = string | { [key: string]: MessageCatalogNode };
export type MessageCatalogDictionary = Record<string, MessageCatalogNode>;
export type MessageCatalogs = Record<
	string,
	Record<string, MessageCatalogDictionary>
>;

function cloneCatalogNode(node: MessageCatalogNode): MessageCatalogNode {
	if (typeof node === 'string') return node;
	const out: Record<string, MessageCatalogNode> = {};
	for (const [key, value] of Object.entries(node)) {
		if (UNSAFE_KEYS.has(key)) continue;
		out[key] = cloneCatalogNode(value);
	}
	return out;
}

function mergeCatalogDictionaries(
	target: MessageCatalogDictionary | undefined,
	source: MessageCatalogDictionary,
): MessageCatalogDictionary {
	const out: MessageCatalogDictionary = target
		? (cloneCatalogNode(target) as MessageCatalogDictionary)
		: {};
	for (const [key, value] of Object.entries(source)) {
		if (UNSAFE_KEYS.has(key)) continue;
		const existing = Object.hasOwn(out, key) ? out[key] : undefined;
		if (isPlainObject(existing) && isPlainObject(value)) {
			out[key] = mergeCatalogDictionaries(existing, value);
		} else {
			out[key] = cloneCatalogNode(value);
		}
	}
	return out;
}

/** Deep-merge message catalogs by locale and namespace; later sources win per leaf key. */
export function mergeMessageCatalogs(
	...sources: (MessageCatalogs | undefined)[]
): MessageCatalogs {
	const out: MessageCatalogs = {};
	for (const source of sources) {
		if (!source) continue;
		for (const [locale, namespaces] of Object.entries(source)) {
			if (UNSAFE_KEYS.has(locale) || !isPlainObject(namespaces)) continue;
			out[locale] ??= {};
			const target = out[locale];
			for (const [ns, dictionary] of Object.entries(namespaces)) {
				if (UNSAFE_KEYS.has(ns) || !isPlainObject(dictionary)) continue;
				target[ns] = mergeCatalogDictionaries(
					Object.hasOwn(target, ns) ? target[ns] : undefined,
					dictionary,
				);
			}
		}
	}
	return out;
}

/**
 * Transpose namespace-first catalogs (`{ [ns]: { [locale]: dict } }`)
 * into locale-first `MessageCatalogs` (`{ [locale]: { [ns]: dict } }`).
 */
export function toMessageCatalogs(
	byNamespace: Record<string, Record<string, MessageCatalogDictionary>>,
): MessageCatalogs {
	const out: MessageCatalogs = {};
	for (const [ns, locales] of Object.entries(byNamespace)) {
		if (UNSAFE_KEYS.has(ns) || !isPlainObject(locales)) continue;
		for (const [locale, dictionary] of Object.entries(locales)) {
			if (UNSAFE_KEYS.has(locale) || !isPlainObject(dictionary)) continue;
			out[locale] ??= {};
			out[locale][ns] = mergeCatalogDictionaries(
				Object.hasOwn(out[locale], ns) ? out[locale][ns] : undefined,
				dictionary,
			);
		}
	}
	return out;
}

function lookupCatalogKey(
	catalog: MessageCatalogDictionary | undefined,
	key: string,
): string | undefined {
	if (!catalog) return undefined;
	if (Object.hasOwn(catalog, key) && typeof catalog[key] === 'string') {
		return catalog[key];
	}
	const parts = key.split('.');
	let current: MessageCatalogNode | undefined = catalog;
	for (const part of parts) {
		if (
			UNSAFE_KEYS.has(part) ||
			!current ||
			typeof current !== 'object' ||
			!Object.hasOwn(current, part)
		) {
			return undefined;
		}
		current = current[part];
	}
	return typeof current === 'string' ? current : undefined;
}

function interpolateTemplate(
	template: string,
	params: Record<string, string | number>,
): string {
	return template.replace(
		/(?<!\{)\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}(?!\})|(?<!\{)\{\s*([a-zA-Z0-9_.-]+)\s*\}(?!\})/g,
		(match, doubleName?: string, singleName?: string) => {
			const name = doubleName ?? singleName ?? '';
			return Object.hasOwn(params, name) ? String(params[name]) : match;
		},
	);
}

export interface CreateMessageResolverOptions {
	locale: string;
	fallbackLocale?: string;
	namespaces?: readonly string[];
	playerName?: (playerId: string) => string;
	formatList?: (items: readonly string[]) => string;
}

/**
 * Resolve player-facing text; `undefined` means there is no translation, so
 * callers chain their own fallbacks without comparing strings.
 */
export type Translate = (
	text: Text,
	params?: Record<string, MessageValue>,
) => string | undefined;

type CatalogFinder = (
	rawKey: string,
	params: Record<string, string | number>,
	ns?: string | readonly string[],
) => string | undefined;

const pluralRulesCache = new Map<string, Intl.PluralRules>();

function selectPluralCategory(locale: string, count: number): string {
	let rules = pluralRulesCache.get(locale);
	if (!rules) {
		try {
			rules = new Intl.PluralRules(locale);
		} catch {
			rules = new Intl.PluralRules('en');
		}
		pluralRulesCache.set(locale, rules);
	}
	return rules.select(count);
}

function catalogFinder(
	catalogs: MessageCatalogs,
	options: CreateMessageResolverOptions,
): CatalogFinder {
	const defaultNamespaces = options.namespaces ?? [];
	const locales = localeCandidates(options.locale, options.fallbackLocale);
	return (rawKey, params, ns) => {
		let explicitNs: string | undefined;
		let key = rawKey;
		if (typeof ns !== 'string') {
			const colonIndex = rawKey.indexOf(':');
			if (colonIndex > 0) {
				const prefix = rawKey.slice(0, colonIndex);
				const rest = rawKey.slice(colonIndex + 1);
				if (
					NAMESPACE_PREFIX_RE.test(prefix) &&
					rest.length > 0 &&
					!/^\s/.test(rest)
				) {
					explicitNs = prefix;
					key = rest;
				}
			}
		}
		const searchNamespaces = explicitNs
			? [explicitNs]
			: typeof ns === 'string'
				? [ns]
				: ns && ns.length > 0
					? ns
					: defaultNamespaces;

		const count =
			typeof params.count === 'number' && Number.isFinite(params.count)
				? params.count
				: undefined;

		for (const locale of locales) {
			const localeCatalog = Object.hasOwn(catalogs, locale)
				? catalogs[locale]
				: undefined;
			if (!localeCatalog) continue;
			for (const namespace of searchNamespaces) {
				const dict = Object.hasOwn(localeCatalog, namespace)
					? localeCatalog[namespace]
					: undefined;
				const template =
					(count !== undefined
						? lookupCatalogKey(
								dict,
								`${key}_${selectPluralCategory(locale, count)}`,
							)
						: undefined) ?? lookupCatalogKey(dict, key);
				if (template !== undefined) {
					return interpolateTemplate(template, params);
				}
			}
		}
		return undefined;
	};
}

/**
 * Like `createMessageResolver`, but a missing top-level key returns
 * `undefined`. Nested references that miss render their key.
 */
export function createMessageLookup(
	catalogs: MessageCatalogs,
	options: CreateMessageResolverOptions,
): Translate {
	const find = catalogFinder(catalogs, options);
	const nestedOptions: ResolveMessageOptions = {
		translate: (key, values, ns) => find(key, values, ns) ?? key,
		namespaces: options.namespaces ?? [],
		playerName: options.playerName,
		formatList: options.formatList,
	};
	return (value, params) => {
		const message = toMessageReference(value);
		const mergedParams = { ...message.params, ...params };
		const resolvedParams = resolveMessageParams(mergedParams, nestedOptions);
		return find(
			message.key,
			resolvedParams,
			message.ns ?? options.namespaces ?? [],
		);
	};
}

/**
 * Zero-dependency message resolver for `{ locale -> { namespace -> dictionary } }`
 * catalogs supporting `ns:key` prefixes, nested dot keys, `{param}` / `{{param}}` interpolation,
 * regional locale fallback, and `Intl.PluralRules` `_one`/`_other` plural suffixes.
 * Missing keys render as the key (see `createMessageLookup`).
 */
export function createMessageResolver(
	catalogs: MessageCatalogs,
	options: CreateMessageResolverOptions,
): (value: Text, params?: Record<string, MessageValue>) => string {
	const lookup = createMessageLookup(catalogs, options);
	return (value, params) =>
		lookup(value, params) ?? toMessageReference(value).key;
}

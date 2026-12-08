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
}

function renderMessageValue(
	parameter: MessageValue,
	options: ResolveMessageOptions,
): string | number {
	if (Array.isArray(parameter)) {
		return parameter
			.map((item) => renderMessageValue(item, options))
			.join(', ');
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
	});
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
	const resolvedParams: Record<string, string | number> = {};
	for (const [key, parameter] of Object.entries(mergedParams)) {
		resolvedParams[key] = renderMessageValue(parameter, options);
	}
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
		/\{\{?\s*([a-zA-Z0-9_.-]+)\s*\}?\}/g,
		(match, name: string) =>
			Object.hasOwn(params, name) ? String(params[name]) : match,
	);
}

export interface CreateMessageResolverOptions {
	locale: string;
	fallbackLocale?: string;
	namespaces?: readonly string[];
	playerName?: (playerId: string) => string;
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

function catalogFinder(
	catalogs: MessageCatalogs,
	options: CreateMessageResolverOptions,
): CatalogFinder {
	const defaultNamespaces = options.namespaces ?? [];
	const locales = options.fallbackLocale
		? [options.locale, options.fallbackLocale]
		: [options.locale];
	return (rawKey, params, ns) => {
		let explicitNs: string | undefined;
		let key = rawKey;
		const colonIndex = rawKey.indexOf(':');
		if (colonIndex > 0) {
			explicitNs = rawKey.slice(0, colonIndex);
			key = rawKey.slice(colonIndex + 1);
		}
		const searchNamespaces = explicitNs
			? [explicitNs]
			: typeof ns === 'string'
				? [ns]
				: ns && ns.length > 0
					? ns
					: defaultNamespaces;

		for (const locale of locales) {
			const localeCatalog = catalogs[locale];
			if (!localeCatalog) continue;
			for (const namespace of searchNamespaces) {
				const template = lookupCatalogKey(localeCatalog[namespace], key);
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
	return (value, params) => {
		// Nested references resolve first; the last lookup is the top-level one.
		let missing = false;
		const out = resolveMessage(value, {
			translate: (key, values, ns) => {
				const hit = find(key, values, ns);
				missing = hit === undefined;
				return hit ?? key;
			},
			params,
			namespaces: options.namespaces ?? [],
			playerName: options.playerName,
		});
		return missing ? undefined : out;
	};
}

/**
 * Zero-dependency message resolver for `{ locale -> { namespace -> dictionary } }`
 * catalogs supporting `ns:key` prefixes, nested dot keys, and `{param}` / `{{param}}` interpolation.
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

import type { DevtoolsStore } from '../store.js';
import {
	createDevtoolsElementClass,
	DEFAULT_TAG_NAME,
	type DevtoolsElement,
} from './element.js';
import type { DevtoolsHost } from './host.js';

export type { DevtoolsHistory } from '../history.js';
export type {
	LabBehavior,
	LabDefinition,
	LabField,
	LabGroup,
	LabResetAction,
	LabTrigger,
} from '../lab.js';
export type { DevtoolsElement } from './element.js';
export type {
	AnyGame,
	AnyScenario,
	DevtoolsHost,
	DevtoolsSeat,
	EditResult,
} from './host.js';
export {
	type DevtoolsMessageKey,
	devtoolsMessages,
	humanizeCode,
} from './messages.js';
export { type DevPick, resolvePick } from './pick.js';

/** Register the `<bame-devtools>` custom element (idempotent, browser-only). */
export function defineDevtoolsElement(tagName = DEFAULT_TAG_NAME): void {
	if (typeof customElements === 'undefined')
		throw new Error('defineDevtoolsElement needs a DOM (customElements)');
	if (customElements.get(tagName)) return;
	customElements.define(tagName, createDevtoolsElementClass());
}

export interface MountDevtoolsOptions {
	store: DevtoolsStore;
	host: DevtoolsHost;
	/** Defaults to `document.body`. */
	parent?: HTMLElement;
	tagName?: string;
}

export interface MountedDevtools {
	element: DevtoolsElement;
	/** Swap the host (e.g. a new match) without losing panel state. */
	setHost(host: DevtoolsHost): void;
	/** Remove the element; the store is left to its owner. */
	destroy(): void;
}

/** Create, wire and append a `<bame-devtools>` element. */
export function mountDevtools(options: MountDevtoolsOptions): MountedDevtools {
	const tagName = options.tagName ?? DEFAULT_TAG_NAME;
	defineDevtoolsElement(tagName);
	const element = document.createElement(tagName) as DevtoolsElement;
	element.store = options.store;
	element.host = options.host;
	(options.parent ?? document.body).appendChild(element);
	return {
		element,
		setHost(host) {
			element.host = host;
		},
		destroy() {
			element.remove();
			element.host = null;
			element.store = null;
		},
	};
}

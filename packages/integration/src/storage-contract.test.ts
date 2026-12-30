import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Storage } from '@bame/core';
import { defineStorageContract } from '@bame/core/testing';
import { describe, it } from 'vitest';

/**
 * Checks a real database: `BAME_STORAGE_MODULE` is a module whose default
 * export is a `Storage` (or a promise of one). See `packages/integration/README.md`.
 */
const module = process.env.BAME_STORAGE_MODULE;

if (module) {
	const loaded = import(pathToFileURL(path.resolve(module)).href) as Promise<{
		default: Storage | Promise<Storage>;
	}>;
	defineStorageContract({
		name: module,
		storage: async () => (await loaded).default,
	});
} else {
	describe('storage contract', () => {
		it.skip('runs against BAME_STORAGE_MODULE when it is set', () => {});
	});
}

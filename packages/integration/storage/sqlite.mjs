import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sqliteStorage } from '../../storage/sqlite/dist/index.js';

const folder = path.join(os.tmpdir(), 'bame-contract-sqlite');
fs.rmSync(folder, { recursive: true, force: true });

/** Opens the file again for every call, so nothing is answered from memory. */
const reopening =
	(method) =>
	async (...args) => {
		const storage = sqliteStorage({ file: path.join(folder, 'test.sqlite') });
		try {
			return await storage[method](...args);
		} finally {
			await storage.close();
		}
	};

export default Object.fromEntries(
	['commit', 'get', 'find', 'findMatches', 'create', 'update', 'delete'].map(
		(method) => [method, reopening(method)],
	),
);

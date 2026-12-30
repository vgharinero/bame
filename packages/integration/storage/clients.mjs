import { createRequire } from 'node:module';
import path from 'node:path';

/** Load a database client installed in the folder that `BAME_CLIENTS_FROM` names. */
export function loadClient(name) {
	const folder = process.env.BAME_CLIENTS_FROM;
	if (!folder)
		throw new Error(`Set BAME_CLIENTS_FROM to a folder with ${name} installed`);
	return createRequire(path.resolve(folder, 'package.json'))(name);
}

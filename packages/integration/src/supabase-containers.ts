import { spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const POSTGRES =
	process.env.BAME_POSTGRES_IMAGE ??
	'public.ecr.aws/supabase/postgres:17.6.1.136';
const POSTGREST =
	process.env.BAME_POSTGREST_IMAGE ??
	'public.ecr.aws/supabase/postgrest:v14.13';

const NETWORK = 'bame-test-net';
const DB = 'bame-test-db';
const REST = 'bame-test-rest';

/** `secrets` reach Docker through its environment, not its command line. */
function docker(args: string[], secrets: NodeJS.ProcessEnv = {}, input = '') {
	const { status, stdout, stderr, error } = spawnSync('docker', args, {
		encoding: 'utf8',
		env: { ...process.env, ...secrets },
		input,
		maxBuffer: 64 * 1024 * 1024,
	});
	if (error) throw error;
	if (status !== 0) throw new Error(`docker ${args[0]} failed: ${stderr}`);
	return stdout.trim();
}

const base64url = (value: unknown) =>
	Buffer.from(JSON.stringify(value)).toString('base64url');

async function until(label: string, ready: () => boolean | Promise<boolean>) {
	for (const end = Date.now() + 60_000; Date.now() < end; ) {
		if (await ready()) return;
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	throw new Error(`Timed out waiting for ${label}`);
}

/** Remove what an earlier `startSupabase` left behind, by exact name. */
export function removeSupabase() {
	for (const name of [REST, DB])
		spawnSync('docker', ['rm', '--force', '--volumes', name]);
	spawnSync('docker', ['network', 'rm', NETWORK]);
}

/**
 * Postgres and PostgREST as a Supabase project runs them (same roles, default
 * grants and row limit), in throwaway containers. Never downloads an image.
 */
export async function startSupabase() {
	removeSupabase();
	const password = randomBytes(24).toString('hex');
	const secret = randomBytes(32).toString('hex');
	const token = (role: string) => {
		const body = `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url({
			role,
			sub: 'bame-test-user',
			exp: Math.floor(Date.now() / 1000) + 3600,
		})}`;
		const signature = createHmac('sha256', secret)
			.update(body)
			.digest('base64url');
		return `${body}.${signature}`;
	};

	/** Run SQL like the project's SQL Editor does, as the `postgres` role. */
	const sql = (text: string, role = 'postgres') =>
		docker(
			[
				...['exec', '--interactive', '--env', 'PGPASSWORD', DB],
				...['psql', '-h', '127.0.0.1', '-U', role, '-d', 'postgres'],
				...['-v', 'ON_ERROR_STOP=1', '-qAt'],
			],
			{ PGPASSWORD: password },
			text,
		);

	docker(['network', 'create', NETWORK]);
	docker(
		[
			...['run', '--detach', '--pull=never', '--name', DB],
			...['--network', NETWORK, '--memory', '1g'],
			...['--env', 'POSTGRES_PASSWORD', POSTGRES],
		],
		{ POSTGRES_PASSWORD: password },
	);
	// The image restarts Postgres once after its own migrations.
	await until('Postgres', () =>
		/PostgreSQL init process complete[\s\S]*ready to accept connections/.test(
			spawnSync('docker', ['logs', DB], { encoding: 'utf8' }).output.join('\n'),
		),
	);
	sql(`alter role authenticator with password '${password}'`, 'supabase_admin');

	docker(
		[
			...['run', '--detach', '--pull=never', '--name', REST],
			...['--network', NETWORK, '--memory', '256m'],
			...['--publish', '127.0.0.1::3000'],
			...['--env', 'PGRST_DB_URI', '--env', 'PGRST_JWT_SECRET'],
			...['--env', 'PGRST_DB_SCHEMAS=public'],
			...['--env', 'PGRST_DB_ANON_ROLE=anon'],
			...['--env', 'PGRST_DB_MAX_ROWS=1000'],
			...['--env', 'PGRST_DB_PLAN_ENABLED=true', POSTGREST],
		],
		{
			PGRST_DB_URI: `postgres://authenticator:${password}@${DB}:5432/postgres`,
			PGRST_JWT_SECRET: secret,
		},
	);
	const port = Number(docker(['port', REST, '3000/tcp']).split(':').at(-1));

	// supabase-js talks to `/rest/v1`, which Supabase's gateway maps to PostgREST.
	const agent = new http.Agent({ keepAlive: true });
	const gateway = http.createServer((request, response) => {
		const upstream = http.request(
			{
				agent,
				host: '127.0.0.1',
				port,
				method: request.method,
				path: request.url?.replace(/^\/rest\/v1/, ''),
				headers: request.headers,
			},
			(answer) => {
				response.writeHead(answer.statusCode ?? 502, answer.headers);
				answer.pipe(response);
			},
		);
		upstream.on('error', () => response.destroy());
		request.pipe(upstream);
	});
	await new Promise<void>((resolve) =>
		gateway.listen(0, '127.0.0.1', () => resolve()),
	);
	const url = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;

	const serviceKey = token('service_role');
	/** Wait until PostgREST answers `path` with this status, e.g. after new SQL. */
	const answers = (path: string, status: number) =>
		until(`${path} to answer ${status}`, async () => {
			const response = await fetch(`${url}/rest/v1/${path}`, {
				headers: { authorization: `Bearer ${serviceKey}` },
			}).catch(() => undefined);
			await response?.body?.cancel();
			return response?.status === status;
		});
	await answers('', 200);

	return {
		url,
		serviceKey,
		anonKey: token('anon'),
		userKey: token('authenticated'),
		sql,
		answers,
		stop() {
			gateway.close();
			gateway.closeAllConnections();
			agent.destroy();
			removeSupabase();
		},
	};
}

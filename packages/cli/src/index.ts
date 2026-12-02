#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import {
	CONSOLE_PLAY_TEMPLATE,
	createPackageJson,
	createTsconfigJson,
	GAME_CONTRACT_TEST_TEMPLATE,
	GAME_TEMPLATE,
	REACT_APP_TEMPLATE,
	REACT_INDEX_HTML_TEMPLATE,
	REACT_MAIN_TEMPLATE,
	REACT_SERVER_HANDLER_TEMPLATE,
	REACT_VITE_CONFIG_TEMPLATE,
	type TemplateType,
} from './templates.js';

export function scaffoldProject(
	targetDir: string,
	name: string,
	template: TemplateType,
): void {
	if (fs.existsSync(targetDir)) {
		throw new Error(`Directory "${name}" already exists.`);
	}
	const isReact = template === 'react';
	const srcDir = path.join(targetDir, 'src');
	fs.mkdirSync(srcDir, { recursive: true });

	fs.writeFileSync(path.join(srcDir, 'game.ts'), GAME_TEMPLATE, 'utf-8');
	fs.writeFileSync(
		path.join(srcDir, 'game.test.ts'),
		GAME_CONTRACT_TEST_TEMPLATE,
		'utf-8',
	);
	if (isReact) {
		fs.writeFileSync(
			path.join(targetDir, 'index.html'),
			REACT_INDEX_HTML_TEMPLATE(name),
			'utf-8',
		);
		fs.writeFileSync(
			path.join(targetDir, 'vite.config.ts'),
			REACT_VITE_CONFIG_TEMPLATE,
			'utf-8',
		);
		fs.writeFileSync(
			path.join(srcDir, 'main.tsx'),
			REACT_MAIN_TEMPLATE,
			'utf-8',
		);
		fs.writeFileSync(path.join(srcDir, 'App.tsx'), REACT_APP_TEMPLATE, 'utf-8');
		const serverDir = path.join(srcDir, 'server');
		fs.mkdirSync(serverDir, { recursive: true });
		fs.writeFileSync(
			path.join(serverDir, 'handler.ts'),
			REACT_SERVER_HANDLER_TEMPLATE,
			'utf-8',
		);
	} else {
		fs.writeFileSync(
			path.join(srcDir, 'play.ts'),
			CONSOLE_PLAY_TEMPLATE,
			'utf-8',
		);
	}

	const bundledAgentsMd = new URL('../AGENTS.md', import.meta.url);
	if (fs.existsSync(bundledAgentsMd)) {
		fs.copyFileSync(bundledAgentsMd, path.join(targetDir, 'AGENTS.md'));
	}

	fs.writeFileSync(
		path.join(targetDir, 'tsconfig.json'),
		JSON.stringify(createTsconfigJson(isReact), null, 2),
		'utf-8',
	);

	fs.writeFileSync(
		path.join(targetDir, 'package.json'),
		JSON.stringify(createPackageJson(name, isReact), null, 2),
		'utf-8',
	);
}

const program = new Command();

program
	.name('bame')
	.description('CLI for scaffolding playable Bame turn-based games')
	.version('0.2.0');

program
	.command('init')
	.description('Initialize a new playable Bame project')
	.argument('<name>', 'Project directory name')
	.option(
		'-t, --template <type>',
		'Project template: "console" or "react"',
		'console',
	)
	.action((name: string, options: { template: string }) => {
		if (options.template !== 'console' && options.template !== 'react') {
			console.error(
				`Unknown template "${options.template}". Expected "console" or "react".`,
			);
			process.exit(1);
		}

		const isReact = options.template === 'react';
		const targetDir = path.resolve(process.cwd(), name);
		try {
			scaffoldProject(targetDir, name, options.template);
		} catch (error) {
			console.error(error instanceof Error ? error.message : String(error));
			process.exit(1);
		}

		console.log(`Created Bame (${options.template}) project in ${targetDir}`);
		console.log(
			isReact
				? `Next steps:\n  cd ${name}\n  pnpm install\n  pnpm dev`
				: `Next steps:\n  cd ${name}\n  pnpm install\n  pnpm play`,
		);
	});

function isExecutedDirectly(): boolean {
	const entry = process.argv[1];
	if (!entry) return false;
	try {
		return (
			fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url))
		);
	} catch {
		return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
	}
}

if (isExecutedDirectly()) {
	program.parse();
}

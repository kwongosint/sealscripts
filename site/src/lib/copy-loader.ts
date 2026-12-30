import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Loader } from 'astro/loaders';
import { slots } from './copy-slots';

/**
 * Reads content/copy.md. A `## name` line that matches a known slot starts that slot;
 * any other heading is part of the slot's own text (so privacy and terms can have headings).
 */
export function parseCopy(markdown: string): Map<string, string> {
	const found = new Map<string, string[]>();
	let current: string[] | undefined;
	for (const line of markdown.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
		const name = line.match(/^##\s+(.+?)\s*$/)?.[1].toLowerCase();
		if (name !== undefined && name in slots) {
			current = [];
			found.set(name, current);
		} else {
			current?.push(line);
		}
	}
	return new Map([...found].map(([name, lines]) => [name, lines.join('\n').trim()]));
}

export function copyLoader(path: string): Loader {
	return {
		name: 'copy-loader',
		async load({ config, store, logger, renderMarkdown, watcher }) {
			const file = fileURLToPath(new URL(path, config.root));
			const sync = async () => {
				const copy = parseCopy(await readFile(file, 'utf8'));
				store.clear();
				for (const [name, kind] of Object.entries(slots)) {
					const text = copy.get(name);
					if (text === undefined) logger.warn(`${path} has no "## ${name}" heading`);
					store.set({
						id: name,
						data: { text: (text ?? '').replace(/\s+/g, ' ') },
						rendered: kind === 'block' && text ? await renderMarkdown(text) : undefined,
					});
				}
				const empty = Object.keys(slots).filter((name) => !copy.get(name));
				if (empty.length) logger.info(`${empty.length} empty copy slots: ${empty.join(', ')}`);
			};
			await sync();
			watcher?.add(file);
			watcher?.on('change', (changed) => {
				if (changed === file) void sync();
			});
		},
	};
}

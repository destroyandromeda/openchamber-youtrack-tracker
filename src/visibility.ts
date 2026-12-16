import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { ApiError } from './api.js';
import type { IProject } from './issue.js';

interface ISnapshot {
	key: string;
	label: string;
	projects: IProject[];
	expires: number;
}

const snapshots = new Map<string, ISnapshot>();

/** The provider user ID is only unique within a YouTrack instance. */
export function accountKey(instance: string, id: string): string {
	return createHash('sha256').update(JSON.stringify([instance, id])).digest('hex');
}

function location(key: string): string {
	const dir = process.env.OPENCHAMBER_SERVICE_DATA_DIR;
	if (!dir) throw new ApiError(500, 'OpenChamber не предоставил каталог настроек.');

	return join(dir, `projects-${key}.json`);
}

/** null follows all projects, [] deliberately hides every project. */
export async function selection(key: string): Promise<string[] | null> {
	try {
		const data: unknown = JSON.parse(await readFile(location(key), 'utf8'));
		if (data === null || (Array.isArray(data) && data.every((id) => typeof id === 'string'))) return data;
		throw new Error();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw new ApiError(500, 'Не удалось прочитать настройки проектов.');
	}
}

/** Bind panel requests to a tracker read without retaining the outbound handle. */
export function snapshot(key: string, label: string, projects: IProject[]): string {
	const cursor = randomUUID();
	for (const [id, entry] of snapshots) {
		if (entry.expires < Date.now() || snapshots.size >= 32) snapshots.delete(id);
	}
	snapshots.set(cursor, { key, label, projects, expires: Date.now() + 30 * 60_000 });
	return cursor;
}

export async function settings(body: string): Promise<object> {
	const { cursor, selected } = JSON.parse(body);
	const entry = snapshots.get(cursor);
	if (!entry || entry.expires < Date.now()) throw new ApiError(409, 'Обновите список проектов.');

	const { key, label, projects } = entry;
	if (selected === undefined) return { label, projects, selected: await selection(key) };

	const ids = new Set(projects.map((project) => project.id));
	if (selected !== null && (!Array.isArray(selected) || !selected.every((id) => ids.has(id)))) {
		throw new ApiError(400);
	}
	const path = location(key);
	const tmp = `${path}.${randomUUID()}`;
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	await writeFile(tmp, JSON.stringify(selected), { mode: 0o600 });
	await rename(tmp, path);
	return { saved: true };
}

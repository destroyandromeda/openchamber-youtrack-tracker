import { TRACKER_PROVIDER_CONTAINERS_MAX } from '@openchamber/sdk';

import { Api, ApiError } from './api.js';
import { type IProject } from './issue.js';

interface ISprint {
	id: string;
	name: string;
	archived?: boolean;
	start?: number;
}

interface IBoard {
	projects?: { id: string }[];
	id: string;
	name: string;
	currentSprint?: { id: string } | null;
	sprints: ISprint[];
}

interface IFilter {
	id: string;
	name: string;
}

/** Only projects visible to this request's YouTrack account. */
export async function projects(api: Api, selected: string[] | null = null): Promise<IProject[]> {
	const result: IProject[] = [];
	for (let skip = 0; result.length < TRACKER_PROVIDER_CONTAINERS_MAX; skip += 100) {
		const page = await api.request<IProject[]>('admin/projects', {
			fields: 'id,name,shortName,archived', $top: '100', $skip: String(skip),
		});
		result.push(...page.filter((project) => !project.archived));
		if (page.length < 100) break;
	}

	return result.slice(0, TRACKER_PROVIDER_CONTAINERS_MAX)
		.filter(({ id }) => !selected || selected.includes(id));
}

/** The native Saved menu has one shared budget of 100 entries. */
export async function filters(api: Api, selected: string[] | null): Promise<IFilter[]> {
	const [visible, boards] = await Promise.all([
		projects(api, selected),
		api.request<IBoard[]>('agiles', {
			fields: 'id,name,projects(id),currentSprint(id),sprints(id,name,archived,start)', $top: '100',
		}).catch((error: unknown) => {
			if (error instanceof ApiError && [403, 404].includes(error.status)) return [];
			throw error;
		}),
	]);

	const options = visible.map(({ id, shortName, name }) => ({
		id: `project:${id}`,
		name: `Project · ${shortName} — ${name}`.slice(0, 256),
	}));
	const ids = new Set(visible.map(({ id }) => id));
	const sprints = boards.filter((board) => !selected || board.projects?.some(({ id }) => ids.has(id)))
		.flatMap((board) => (board.sprints ?? [])
		.filter((sprint) => !sprint.archived && sprint.name)
		.map((sprint) => ({
			board, sprint, current: board.currentSprint?.id === sprint.id,
		})))
		.sort((a, b) => Number(b.current) - Number(a.current) || (b.sprint.start ?? 0) - (a.sprint.start ?? 0))
		.map(({ board, sprint, current }) => ({
			id: `sprint:${board.id}:${sprint.id}`,
			name: `Sprint${current ? ' ★' : ''} · ${board.name} — ${sprint.name}`.slice(0, 256),
		}));

	const slots = Math.max(50, 100 - sprints.length);
	return [...options.slice(0, slots), ...sprints].slice(0, 100);
}

/** Resolve stable IDs under the current handle, never reuse another account's board names. */
export async function scope(api: Api, mapped: string | null, saved: string | null | undefined,
	selected: string[] | null): Promise<string[] | null> {
	const terms: string[] = [];
	const project = saved?.match(/^project:(\d+-\d+)$/);
	const sprint = saved?.match(/^sprint:(\d+-\d+):(\d+-\d+)$/);
	if (saved && !project && !sprint) throw new ApiError(400, 'Выберите проект или спринт заново.');

	const projectId = project?.[1] ?? mapped;
	if (selected && projectId && !selected.includes(projectId)) return null;
	if (selected && !projectId) {
		const visible = await projects(api, selected);
		if (!visible.length) return null;
		terms.push(`project: ${visible.map(({ shortName }) => `{${shortName}}`).join(', ')}`);
	}
	if (projectId) {
		const { shortName } = await api.request<IProject>(`admin/projects/${projectId}`, {
			fields: 'shortName',
		});
		terms.push(`project: {${shortName}}`);
	}
	if (sprint) {
		const path = `agiles/${sprint[1]}`;
		const [board, iteration] = await Promise.all([
			api.request<IBoard>(path, { fields: 'name' }),
			api.request<ISprint>(`${path}/sprints/${sprint[2]}`, { fields: 'name' }),
		]);
		if (/[{}:\r\n]/.test(board.name) || /[{}\r\n]/.test(iteration.name)) {
			throw new ApiError(400, 'Имя доски или спринта содержит спецсимволы поиска YouTrack.');
		}
		terms.push(`Board ${board.name}: {${iteration.name}}`);
	}

	return terms;
}

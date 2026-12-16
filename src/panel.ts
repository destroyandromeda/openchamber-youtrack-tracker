import { connectHost } from '@openchamber/sdk';
import { applyHostReady, mountButton, mountCheckbox, mountSearchField } from '@openchamber/sdk/ui';

import type { IProject } from './issue.js';

interface ISettings {
	label: string;
	projects: IProject[];
	selected: string[] | null;
}

const host = connectHost();
const el = (id: string): HTMLElement => document.getElementById(id)!;
const ru = navigator.language.startsWith('ru');
const text = (russian: string, english: string): string => ru ? russian : english;
const status = el('status');
let mounted = false;
let generation = 0;
let cursor = '';
let projects: IProject[] = [];
let checked = new Set<string>();
let query = '';
let busy = false;
let dirty = false;
let saveButton: ReturnType<typeof mountButton>;
let all: ReturnType<typeof mountButton>;
let none: ReturnType<typeof mountButton>;
let boxes: ReturnType<typeof mountCheckbox>[] = [];

function update(): void {
	el('count').textContent = `${text('Выбрано', 'Selected')}: ${checked.size} / ${projects.length}`;
	saveButton.update({ disabled: !dirty || !cursor || busy });
	all.update({ disabled: busy || !cursor });
	none.update({ disabled: busy || !cursor });
}

function render(): void {
	boxes.forEach((box) => box.dispose());
	boxes = [];
	const rows = el('rows');
	rows.textContent = '';

	for (const project of projects) {
		const label = `${project.shortName} · ${project.name}`;
		if (!label.toLowerCase().includes(query)) continue;

		const row = document.createElement('div');
		rows.append(row);
		const box = mountCheckbox(row, {
			label, checked: checked.has(project.id), disabled: busy,
			onChange(value) {
				if (value) checked.add(project.id);
				else checked.delete(project.id);
				box.update({ checked: value });
				dirty = true;
				status.textContent = '';
				update();
			},
		});
		boxes.push(box);
	}
	if (cursor && !boxes.length) rows.textContent = text('Нет проектов', 'No projects found');
	update();
}

function selectAll(enabled: boolean): void {
	checked = new Set(enabled ? projects.map(({ id }) => id) : []);
	dirty = true;
	status.textContent = '';
	render();
}

async function request(selected?: string[] | null): Promise<string> {
	const result = await host.serviceRequest({
		method: 'POST', path: '/projects', body: JSON.stringify({ cursor, selected }),
	});
	if (result.status !== 200) throw new Error();
	return result.body;
}

async function load(): Promise<void> {
	const current = ++generation;
	cursor = '';
	projects = [];
	checked.clear();
	dirty = false;
	busy = true;
	el('account').textContent = '';
	status.textContent = text('Загрузка…', 'Loading…');
	render();
	try {
		const result = await host.tracker.list({ cursor: 'youtrack:project-settings' });
		if (current !== generation) return;
		if (!result.connected || !result.cursor) {
			status.textContent = text('Подключите YouTrack в Integrations.', 'Connect YouTrack in Integrations.');
			return;
		}
		cursor = result.cursor;
		const data: ISettings = JSON.parse(await request());
		if (current !== generation) return;
		el('account').textContent = data.label;
		projects = data.projects;
		checked = new Set(projects.filter(({ id }) => !data.selected || data.selected.includes(id)).map(({ id }) => id));
		status.textContent = '';
	} catch {
		if (current !== generation) return;
		cursor = '';
		status.textContent = text('Не удалось загрузить проекты.', 'Could not load projects.');
	} finally {
		if (current === generation) {
			busy = false;
			render();
		}
	}
}

async function save(): Promise<void> {
	const current = generation;
	busy = true;
	render();
	try {
		await request(checked.size && checked.size === projects.length ? null : [...checked]);
		if (current !== generation) return;
		dirty = false;
		status.textContent = text('Сохранено. Откройте Integrations или поиск заново.',
			'Saved. Reopen Integrations or the issue picker.');
	} catch {
		if (current === generation) status.textContent = text('Не сохранено. Обновите список.',
			'Not saved. Reload the project list.');
	} finally {
		if (current === generation) {
			busy = false;
			render();
		}
	}
}

host.onReady((context) => {
	applyHostReady(context, document.documentElement);
	if (mounted) return;
	mounted = true;
	document.documentElement.lang = ru ? 'ru' : 'en';
	el('reload').previousElementSibling!.textContent = text('Проекты YouTrack', 'YouTrack projects');
	mountButton(el('reload'), { label: text('Обновить', 'Reload'), size: 'xs', variant: 'ghost', onClick: load });
	const search = mountSearchField(el('search'), {
		value: '', placeholder: text('Ключ или название проекта', 'Project key or name'),
		onChange(value) {
			query = value.trim().toLowerCase();
			search.update({ value });
			render();
		},
	});
	all = mountButton(el('actions'), { label: text('Выбрать все', 'Select all'), size: 'xs',
		variant: 'outline', onClick: () => selectAll(true) });
	none = mountButton(el('actions'), { label: text('Снять все', 'Clear all'), size: 'xs',
		variant: 'ghost', onClick: () => selectAll(false) });
	saveButton = mountButton(el('save'), { label: text('Сохранить', 'Save'), size: 'sm', onClick: save });
});

host.onConnection(() => { if (mounted) void load(); });

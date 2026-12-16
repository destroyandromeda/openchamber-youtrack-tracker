import type { TrackerProviderContainer, TrackerProviderItemSummary } from '@openchamber/sdk';

import { category, type IValue } from './state.js';

export interface IProject {
	id: string;
	name: string;
	shortName: string;
	archived?: boolean;
}

type TValue = IValue | string | number | boolean;

export interface IIssue {
	idReadable: string;
	summary: string;
	description?: string | null;
	project: IProject;
	reporter?: { name: string };
	created?: number;
	updated?: number;
	resolved?: number | null;
	customFields: {
		id: string;
		name: string;
		$type?: string;
		value: TValue | TValue[] | null;
	}[];
}

export const liveFields = 'idReadable,summary,resolved,customFields(id,name,value(id,name,isResolved))';
export const issueFields = 'id,idReadable,summary,resolved,project(id,name,shortName),reporter(name),' +
	'created,updated,customFields(id,name,value(id,name,fullName,login,isResolved))';

/** Одинаковый ключ проекта для списка, маппинга и карточки. */
export function container(project: IProject): TrackerProviderContainer {
	const key = project.shortName;

	return { id: project.id, key, name: project.name.slice(0, 256) };
}

function display(value: TValue): string {
	if (typeof value !== 'object') return String(value);

	return value.fullName || value.name || value.login || '';
}

/** Общий статус для списка, карточек и бейджей. */
export function live(issue: IIssue): {
	identifier: string;
	title: string;
	state: { id: string | null; name: string; category: ReturnType<typeof category> };
} {
	const field = issue.customFields.find((item) => item.name === 'State') ??
		issue.customFields.find((item) => item.$type === 'StateIssueCustomField');
	const value = field?.value;
	const state = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
	const name = state?.name || (issue.resolved ? 'Resolved' : 'Open');

	return {
		identifier: issue.idReadable,
		title: issue.summary.slice(0, 4096),
		state: {
			id: state?.id ?? state?.name ?? null,
			name: name.slice(0, 256),
			category: category(name, state?.isResolved ?? (issue.resolved ? true : undefined)),
		},
	};
}

/** Список и карточка должны отдавать одинаковые поля для одной ревизии. */
export function summary(issue: IIssue, instance: string): TrackerProviderItemSummary {
	const fields = [];

	if (issue.reporter?.name) {
		fields.push({ id: 'reporter', label: 'Reporter', value: issue.reporter.name });
	}
	if (issue.created) {
		fields.push({ id: 'created', label: 'Created', value: new Date(issue.created).toISOString() });
	}

	for (const field of issue.customFields) {
		if (fields.length >= 20) break;
		if (field.value == null || field.name === 'State' || field.$type === 'StateIssueCustomField') continue;

		const values = Array.isArray(field.value) ? field.value : [field.value];
		const value = values.map(display).filter(Boolean).join(', ').trim().slice(0, 1024);

		if (value) fields.push({ id: field.id || field.name, label: field.name.slice(0, 128), value });
	}

	return {
		...live(issue),
		id: issue.idReadable,
		url: new URL(`/issue/${encodeURIComponent(issue.idReadable)}`, instance).href,
		container: container(issue.project),
		updatedAt: issue.updated ? new Date(issue.updated).toISOString() : null,
		...(fields.length && { fields }),
	};
}

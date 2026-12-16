import type { TrackerProviderStateCategory } from '@openchamber/sdk';

import { Api, ApiError } from './api.js';

export interface IValue {
	id?: string;
	name?: string;
	fullName?: string;
	login?: string;
	isResolved?: boolean;
	ordinal?: number;
}

interface IProjectField {
	$type?: string;
	field: { name: string };
	bundle?: { values: IValue[] };
}

/** Метка isResolved важнее предположений по названию открытого статуса. */
export function category(name: string, resolved?: boolean): TrackerProviderStateCategory {
	if (/cancel|won['’]?t (fix|do)|duplicate|invalid|obsolete|отмен|дубликат|отклон/i.test(name)) {
		return 'canceled';
	}

	if (resolved ?? /^(fixed|done|resolved|closed|completed|готово|закрыта?|выполнено)$/i.test(name)) {
		return 'done';
	}

	return /progress|review|testing|started|работе|провер|ревью|тестир/i.test(name)
		? 'in-progress' : 'todo';
}

/** Идентификаторы совпадают с value.id в карточках задач. */
export async function projectStates(api: Api, project: string): Promise<{
	field: string;
	states: { id: string; name: string; category: TrackerProviderStateCategory; position: number }[];
}> {
	const fields = await api.request<IProjectField[]>(
		`admin/projects/${encodeURIComponent(project)}/customFields`,
		{ fields: 'field(name),bundle(values(id,name,isResolved,ordinal))', $top: '200' },
	);
	const field = fields.find((item) => item.field.name === 'State') ??
		fields.find((item) => item.$type === 'StateProjectCustomField');

	if (!field?.bundle?.values) throw new ApiError(422, 'В проекте недоступен список статусов State.');

	const states = field.bundle.values.slice(0, 200).flatMap((value, index) => {
		if (!value.name) return [];

		return [{
			id: value.id ?? value.name,
			name: value.name,
			category: category(value.name, value.isResolved),
			position: value.ordinal ?? index,
		}];
	});

	return { field: field.field.name, states };
}

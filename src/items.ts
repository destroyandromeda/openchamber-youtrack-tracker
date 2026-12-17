import {
	TRACKER_PROVIDER_RESPONSE_MAX,
	type TrackerProviderInputs,
	type TrackerProviderItem,
	type TrackerProviderItemSummary,
} from '@openchamber/sdk';

import { Api, ApiError } from './api.js';
import { scope } from './filters.js';
import { type IIssue, issueFields, summary } from './issue.js';

interface IComment {
	id: string;
	text: string;
	author?: { name: string };
	created: number;
	deleted?: boolean;
}

const budget = TRACKER_PROVIDER_RESPONSE_MAX - 2048;

/**
 * YouTrack writes picture links as instance-relative paths (/files/…, /youtrack/api/files/…).
 * The card renders them against the OpenChamber origin, so every picture breaks. Signed
 * URLs work without a token once they are absolute. YouTrack also keeps a width hint
 * inside the link target: ![image.png](/files/1-1){width=70%} — move it outside the URL
 * so the picture renders and keeps its size.
 */
const RELATIVE_PICTURE = /(!\[[^\]]*\]\()\s*(\/(?!\/)[^)\s]*)\)?/g;
const WIDTH_HINT = /(\{width=[^}\s]+\})/g;

function absolutePictures(body: string, instance: string): string {
	const origin = new URL(instance).origin;

	return body.replace(RELATIVE_PICTURE, (_, head: string, url: string) => {
		const width = url.match(WIDTH_HINT)?.[0] ?? '';
		return `${head}${origin}${url.replace(WIDTH_HINT, '')})${width}`;
	});
}

/** Курсор считает исходные задачи, включая пропущенные локальным фильтром. */
export async function list(api: Api, instance: string, input: TrackerProviderInputs['items.list'], selected: string[] | null):
	Promise<{ items: TrackerProviderItemSummary[]; hasMore: boolean; cursor: string | null }> {
	let offset = Number(input.cursor ?? 0);
	if (!Number.isSafeInteger(offset) || offset < 0) throw new ApiError(400);

	const terms = await scope(api, input.containerId, input.savedFilter, selected);
	if (!terms) return { items: [], hasMore: false, cursor: null };
	if (input.people === 'me') terms.push('Assignee: me');
	if (input.people === 'created') terms.push('reporter: me');
	if (input.state === 'open') terms.push('#Unresolved');
	if (input.query?.trim()) terms.push(`(${input.query.trim()})`);
	// A large selection can exceed the SDK query limit. Still enforce IDs on every row.
	if (selected && !input.containerId && !input.savedFilter?.startsWith('project:') &&
		terms.join(' ').length > 2048) terms.shift();

	const items: TrackerProviderItemSummary[] = [];
	let remaining = budget;
	let hasMore = true;

	// Ограничиваем число запросов при редких статусах в больших проектах.
	pages: for (let page = 0; page < 4; page++) {
		const rows = await api.request<IIssue[]>('issues', {
			fields: issueFields, query: terms.join(' '), $skip: String(offset), $top: '51',
		});
		hasMore = rows.length > 50;

		for (const row of rows.slice(0, 50)) {
			if (selected && !selected.includes(row.project.id)) {
				offset++;
				continue;
			}
			const item = summary(row, instance);
			if (input.state === 'all' || input.state === 'open' || item.state?.category === input.state) {
				remaining -= Buffer.byteLength(JSON.stringify(item)) + 1;
				if (remaining < 0 || items.length === 50) {
					hasMore = true;
					break pages;
				}
				items.push(item);
			}
			offset++;
		}
		if (!hasMore || items.length === 50) break;
	}

	return { items, hasMore, cursor: hasMore ? String(offset) : null };
}

/** Не путать отсутствующую задачу с ошибкой загрузки комментариев. */
export async function get(api: Api, instance: string, id: string,
	selected: string[] | null = null): Promise<TrackerProviderItem | null> {
	const path = `issues/${encodeURIComponent(id)}`;
	const issue = await api.request<IIssue>(path, { fields: `${issueFields},description` })
		.catch((error: unknown) => {
			if (error instanceof ApiError && error.status === 404) return null;
			throw error;
		});
	if (!issue || (selected && !selected.includes(issue.project.id))) return null;

	const item = {
		...summary(issue, instance),
		description: issue.description ? absolutePictures(issue.description, instance).slice(0, 262144) : null,
	};
	const rows = await api.request<IComment[]>(`${path}/comments`, {
		fields: 'id,text,author(name),created,deleted', $top: '100',
	});
	const comments = [];
	let remaining = budget - Buffer.byteLength(JSON.stringify(item));

	for (const row of rows) {
		if (row.deleted) continue;

		const comment = {
			id: row.id,
			body: absolutePictures(row.text, instance).slice(0, 65536),
			author: row.author ? { name: row.author.name?.slice(0, 256) ?? null, avatarUrl: null } : null,
			createdAt: row.created ? new Date(row.created).toISOString() : null,
		};
		remaining -= Buffer.byteLength(JSON.stringify(comment)) + 1;
		if (remaining < 0) break;

		comments.push(comment);
	}

	return { ...item, comments };
}

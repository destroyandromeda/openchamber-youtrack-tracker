import type { TrackerProviderRequest } from '@openchamber/sdk';

import { Api, ApiError } from './api.js';
import { filters, projects } from './filters.js';
import { container, type IIssue, live, liveFields } from './issue.js';
import { get, list } from './items.js';
import { projectStates } from './state.js';
import { accountKey, selection, snapshot } from './visibility.js';

interface IUser {
	id: string;
	login: string;
	name?: string;
	avatarUrl?: string;
}

/** Принимаем только один сегмент пути YouTrack. */
function identifier(value: unknown): string {
	if (typeof value !== 'string' || !/^[\p{L}\d_.-]+-\d+$/u.test(value)) throw new ApiError(400);

	return value;
}

export async function dispatch(request: TrackerProviderRequest, signal: AbortSignal): Promise<unknown> {
	if (request.method === 'auth.status') throw new ApiError(400);

	const { input, session: { instance, handle } } = request;
	const api = new Api(handle, signal);
	const account = request.session.account;
	const key = account ? accountKey(instance, account.id) : null;
	const selected = key ? await selection(key) : null;

	switch (request.method) {
		case 'auth.probe': {
			try {
				const user = await api.request<IUser>('users/me', { fields: 'id,login' });
				return { supported: Boolean(user?.id), ...(!user?.id && { message: 'Проверьте URL YouTrack.' }) };
			} catch (error) {
				if (!(error instanceof ApiError)) throw error;
				if ([401, 403].includes(error.status)) return { supported: true };

				return { supported: false, message: error.message };
			}
		}
		case 'auth.verify': {
			const user = await api.request<IUser>('users/me', { fields: 'id,login,name,email,avatarUrl' });
			if (!user?.id || !user.login || user.login === 'guest') {
				throw new ApiError(403, 'Токен не подтверждён: YouTrack не вернул профиль пользователя.');
			}

			const account = { id: user.id, login: user.login, name: user.name || undefined };
			if (!user.avatarUrl) return { account };

			const avatar = new URL(user.avatarUrl, instance);
			if (avatar.origin !== instance) return { account };

			return { account: { ...account, avatarUrl: avatar.href } };
		}
		case 'containers.list':
			return { containers: (await projects(api, selected)).map(container) };
		case 'filters.list':
			return { filters: await filters(api, selected) };
		case 'states.list': {
			const { states } = await projectStates(api, identifier(input.containerId));
			return { states };
		}
		case 'items.list':
			if (input.cursor === 'youtrack:project-settings' && key && account) {
				const label = `${account.login || account.id} · ${new URL(instance).host}`;
				const cursor = snapshot(key, label, await projects(api));
				return { items: [], cursor, hasMore: true };
			}
			return list(api, instance, {
				state: String(input.state ?? 'open'), priority: 'all',
				people: input.people === 'me' || input.people === 'created' ? input.people : 'any',
				savedFilter: typeof input.savedFilter === 'string' ? input.savedFilter : null,
				containerId: input.containerId ? identifier(input.containerId) : null,
				query: typeof input.query === 'string' ? input.query : undefined,
				cursor: typeof input.cursor === 'string' ? input.cursor : undefined,
			}, selected);
		case 'items.get':
			return { item: await get(api, instance, identifier(input.id), selected) };
		case 'items.liveSummaries': {
			if (!Array.isArray(input.identifiers) || input.identifiers.length > 50) throw new ApiError(400);
			const ids = new Set(input.identifiers.map(identifier).map((id) => id.toUpperCase()));
			const items: {
				identifier: string;
				title: string;
				state: Omit<ReturnType<typeof live>['state'], 'id'>;
			}[] = [];
			let batch: string[] = [];

			async function flush(): Promise<void> {
				const issues = await api.request<IIssue[]>('issues', {
					fields: liveFields, query: batch.map((id) => `#${id}`).join(' or '), $top: String(batch.length),
				});
				for (const issue of issues) {
					const { identifier, title, state: { name, category } } = live(issue);
					if (ids.has(identifier.toUpperCase())) items.push({ identifier, title, state: { name, category } });
				}
				batch = [];
			}

			for (const id of ids) {
				if (batch.join(' or #').length + id.length > 2000) await flush();
				batch.push(id);
			}
			if (batch.length) await flush();

			return { items };
		}
		case 'items.updateState': {
			const id = identifier(input.id);
			const issue = await api.request<IIssue>(`issues/${encodeURIComponent(id)}`, {
				fields: 'idReadable,project(id)',
			});
			const { field, states } = await projectStates(api, issue.project.id);
			const target = states.find((state) => state.id === input.stateId);
			if (!target) throw new ApiError(400, 'Статус недоступен в этом проекте.');

			await api.request('commands', {}, {
				query: `${field} ${target.name}`, issues: [{ idReadable: issue.idReadable }],
			});
			return { item: await get(api, instance, id) };
		}
		case 'comments.create': {
			const id = identifier(input.identifier);
			if (typeof input.body !== 'string' || !input.body.trim()) throw new ApiError(400);

			try {
				const comment = await api.request<{ id: string }>(
					`issues/${encodeURIComponent(id)}/comments`, { fields: 'id' }, { text: input.body },
				);
				return { comment: { id: comment.id } };
			} catch (error) {
				if (error instanceof ApiError && error.status === 404) return { comment: null };
				throw error;
			}
		}
		default:
			throw new ApiError(400);
	}
}

import { createTrackerOutbound, TrackerOutboundError } from '@openchamber/sdk';

const outbound = createTrackerOutbound({ env: process.env });

const errors: Record<number, string> = {
	400: 'YouTrack отклонил запрос. Проверьте поиск или допустимость перехода статуса.',
	401: 'YouTrack не принял Permanent Token. Подключите аккаунт заново.',
	403: 'Нет доступа. Проверьте область YouTrack у токена и права пользователя.',
	404: 'Ресурс не найден. Проверьте адрес YouTrack и доступ к проекту или задаче.',
	429: 'Слишком много запросов к YouTrack. Повторите позже.',
	502: 'Нет ответа API YouTrack. Проверьте адрес сервера и подключение.',
	504: 'Истекло время ожидания YouTrack. Проверьте сеть и VPN.',
};

export class ApiError extends Error {
	constructor(readonly status: number, message = errors[status] ?? `Ошибка YouTrack HTTP ${status}`) {
		super(message);
	}
}

/** Один экземпляр на вызов: handle действителен только до ответа хосту. */
export class Api {
	constructor(private handle: string, private signal: AbortSignal) {}

	async request<T>(path: string, query: Record<string, string> = {}, body?: object): Promise<T> {
		if (this.signal.aborted) throw new ApiError(504);
		if (Object.values(query).some((value) => value.length > 2048)) {
			throw new ApiError(400, 'Сократите поисковый запрос.');
		}

		const result = await outbound.request(this.handle, {
			path: `/api/${path}`,
			query,
			method: body ? 'POST' : 'GET',
			headers: { accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
			body: body && JSON.stringify(body),
		}).catch((error: unknown) => {
			const timeout = error instanceof TrackerOutboundError &&
				(error.status === 504 || /timeout/i.test(error.code));

			throw new ApiError(timeout ? 504 : 502);
		});

		if (result.status < 200 || result.status >= 300) throw new ApiError(result.status);
		if (path === 'commands' && !result.body.trim()) return undefined as T;

		try {
			return JSON.parse(result.body);
		} catch {
			throw new ApiError(502);
		}
	}
}

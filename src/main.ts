import { createServer } from 'node:http';

import {
	readTrackerProviderRequest,
	TRACKER_PROVIDER_PATH,
	TRACKER_PROVIDER_RESPONSE_MAX,
	trackerProviderTimeoutMs,
	type TrackerProviderRequest,
} from '@openchamber/sdk';
import { trackerProviderSchemasV1 as schemas } from '@openchamber/sdk/schemas';

import { ApiError } from './api.js';
import { dispatch } from './dispatch.js';
import { settings } from './visibility.js';

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const token = process.env.OPENCHAMBER_SERVICE_TOKEN;
if (!token || !Number.isInteger(port) || port < 1 || port > 65535) {
	throw new Error('Запустите сервис через OpenChamber.');
}

async function answer(request: TrackerProviderRequest): Promise<string> {
	const signal = AbortSignal.timeout(trackerProviderTimeoutMs(request.method) - 1000);
	const deadline = new Promise<never>((_, reject) => {
		signal.addEventListener('abort', () => reject(new ApiError(504)), { once: true });
	});

	try {
		const data = await Promise.race([dispatch(request, signal), deadline]);
		const parsed = schemas.data[request.method].safeParse(data);
		if (!parsed.success) throw new ApiError(502, 'Ответ YouTrack не соответствует схеме трекера.');

		const result = JSON.stringify({ ok: true, data: parsed.data });
		if (Buffer.byteLength(result) > TRACKER_PROVIDER_RESPONSE_MAX) throw new ApiError(413);

		return result;
	} catch (error) {
		const { status, message } = error instanceof ApiError ? error : new ApiError(502);
		return JSON.stringify({ ok: false, error: { status, message } });
	}
}

createServer(async (req, res) => {
	if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
	if (req.method === 'GET' && req.url === '/health') return res.writeHead(200).end('ok');
	if (req.method !== 'POST' || (req.url !== TRACKER_PROVIDER_PATH && req.url !== '/projects')) {
		return res.writeHead(404).end();
	}

	try {
		const chunks = [];
		let size = 0;
		for await (const chunk of req) {
			size += chunk.length;
			if (size > 2_000_000) return res.writeHead(413).end();
			chunks.push(chunk);
		}

		const raw = Buffer.concat(chunks).toString('utf8');
		if (req.url === '/projects') {
			const data = await settings(raw);
			return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data));
		}
		const request = readTrackerProviderRequest(raw);
		if (!request) return res.writeHead(400).end();

		const body = await answer(request);
		res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(body);
	} catch (error) {
		if (error instanceof ApiError) return res.writeHead(error.status).end(error.message);
		res.writeHead(500).end();
	}
}).listen(port, [127, 0, 0, 1].join('.'));

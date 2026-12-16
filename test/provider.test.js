import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { parseManifestJson, trackerProviderSchemasV1 as schemas } from '@openchamber/sdk/schemas';

const local = [127, 0, 0, 1].join('.');

async function listen(server) {
	server.listen(0, local);
	await once(server, 'listening');
	return server.address().port;
}

test('OpenChamber 2.10.1: package, health, ten tracker methods and errors', async (t) => {
	const manifest = await readFile('package.json', 'utf8');
	assert.equal(parseManifestJson(manifest, { hostVersion: '2.10.1' }).ok, true);
	const entry = JSON.parse(manifest).openchamber.contributes.service.entry;
	const project = { id: '0-1', shortName: 'DEV', name: 'Development' };
	const states = [{ id: 's1', name: 'Open' }, { id: 's2', name: 'Fixed', isResolved: true }];
	const issue = {
		idReadable: 'DEV-1', summary: 'Test', description: 'Details', project,
		customFields: [{ name: 'State', value: states[0] }, { id: 'f', name: 'Count', value: 0 }],
	};
	const profile = { id: '1-2', login: 'developer', name: 'Developer', avatarUrl: '/avatar' };
	const sprint = { id: '109-7', name: 'Week 7' };
	const board = {
		id: '108-3', name: 'Dev Team', currentSprint: sprint,
		sprints: [{ id: '109-6', name: 'Week 6', archived: true }, sprint],
	};
	let restricted = false;
	const handle = randomUUID();
	const secret = randomUUID();
	let failure = 0;
	let last;

	const host = createServer(async (req, res) => {
		assert.equal(req.url, '/tracker/outbound');
		assert.ok(req.headers.authorization === `Bearer ${handle}`);
		let raw = '';
		for await (const chunk of req) raw += chunk;
		last = schemas.outboundRequest.parse(JSON.parse(raw));
		const { path, method, body } = last;

		const routes = {
			'/api/agiles': [board],
			'/api/agiles/108-3': board,
			'/api/agiles/108-3/sprints/109-7': sprint,
			'/api/users/me': profile,
			'/api/admin/projects': [project, { ...project, archived: true }],
			'/api/admin/projects/0-1': project,
			'/api/admin/projects/0-1/customFields': [{ field: { name: 'State' }, bundle: { values: states } }],
			'/api/issues': [issue],
			'/api/issues/DEV-1': issue,
			'/api/issues/DEV-1/comments': [{ id: 'c', text: 'Hello', author: profile, created: 1234 }],
		};
		let data = routes[path];
		if (path === '/api/commands') {
			assert.equal(method, 'POST');
			assert.deepEqual(JSON.parse(body), { query: 'State Fixed', issues: [{ idReadable: 'DEV-1' }] });
			issue.customFields[0].value = states[1];
		} else if (method === 'POST') {
			assert.equal(path, '/api/issues/DEV-1/comments');
			assert.deepEqual(JSON.parse(body), { text: 'Reply' });
			data = { id: 'c2' };
		}

		const status = failure || (restricted && path === '/api/agiles' ? 403 : 0) ||
			(data ? 200 : path === '/api/commands' ? 204 : 404);
		res.end(JSON.stringify({ status, headers: {}, body: JSON.stringify(data) ?? '' }));
	});
	const callback = await listen(host);
	t.after(() => host.close());
	const reserve = createServer();
	const port = await listen(reserve);
	reserve.close();
	await once(reserve, 'close');

	const child = spawn(process.execPath, [entry], {
		env: {
			OPENCHAMBER_SERVICE_PORT: String(port),
			OPENCHAMBER_SERVICE_TOKEN: secret,
			OPENCHAMBER_HOST_CALLBACK_URL: `http://${local}:${callback}`,
		},
		stdio: ['ignore', 'ignore', 'inherit'],
	});
	t.after(() => child.kill());
	const base = `http://${local}:${port}`;
	const headers = { authorization: `Bearer ${secret}`, 'content-type': 'application/json' };
	for (let i = 0; i < 100; i++) {
		if (await fetch(`${base}/health`, { headers }).catch(() => null)) break;
		await delay(30);
	}
	assert.equal((await fetch(`${base}/health`, { headers })).status, 200);
	assert.equal((await fetch(`${base}/health`)).status, 401);
	assert.equal((await fetch(`${base}/tracker`, { method: 'POST', headers, body: '{}' })).status, 400);

	async function call(method, input = {}, expectedError = 0) {
		const account = method.startsWith('auth.') ? null : { id: profile.id, login: profile.login };
		const session = { instance: 'https://tracker.example.org', handle, account };
		const response = await fetch(`${base}/tracker`, {
			method: 'POST', headers,
			body: JSON.stringify({ v: 1, provider: 'ext-youtrack', requestId: randomUUID(), method, session, input }),
		});
		assert.equal(response.status, 200);
		const result = schemas.envelope.parse(await response.json());
		if (expectedError) return assert.equal(result.error?.status, expectedError);

		assert.equal(result.ok, true, `${method}: ${result.error?.message}`);
		return schemas.data[method].parse(result.data);
	}

	failure = 401;
	assert.equal((await call('auth.probe')).supported, true);
	for (failure of [401, 403, 404, 504]) await call('auth.verify', {}, failure);
	assert.equal((await call('auth.probe')).supported, false);
	failure = 0;

	assert.equal((await call('auth.verify')).account.login, profile.login);
	assert.equal((await call('containers.list')).containers.length, 1);
	const { filters } = await call('filters.list');
	assert.deepEqual(filters.map(({ id }) => id), ['project:0-1', 'sprint:108-3:109-7']);
	assert.match(filters[1].name, /★/);
	restricted = true;
	assert.deepEqual((await call('filters.list')).filters, [filters[0]]);
	restricted = false;
	await call('items.list', { savedFilter: filters[0].id, people: 'created', state: 'all' });
	assert.equal(last.query.query, 'project: {DEV} reporter: me');
	await call('items.list', {
		savedFilter: filters[1].id, containerId: project.id, people: 'me', state: 'open', query: 'bug',
	});
	assert.equal(last.query.query, 'project: {DEV} Board Dev Team: {Week 7} Assignee: me #Unresolved (bug)');
	await call('items.list', { savedFilter: 'project:../../users/me' }, 400);
	assert.equal((await call('states.list', { containerId: project.id })).states[1].category, 'done');
	const page = await call('items.list', { query: 'Test', containerId: project.id, state: 'open' });
	assert.equal(last.query.query, 'project: {DEV} #Unresolved (Test)');
	assert.equal(page.items[0].fields[0].value, '0');
	assert.equal((await call('items.get', { id: 'DEV-2' })).item, null);
	assert.equal((await call('items.get', { id: 'DEV-1' })).item.comments[0].body, 'Hello');
	const changed = await call('items.updateState', { id: 'DEV-1', stateId: 's2' });
	assert.equal(changed.item.state.category, 'done');
	const live = await call('items.liveSummaries', { identifiers: ['DEV-1', 'DEV-2'] });
	assert.equal(last.query.query, '#DEV-1 or #DEV-2');
	assert.equal(live.items[0].state.name, 'Fixed');
	assert.equal((await call('comments.create', { identifier: 'DEV-1', body: 'Reply' })).comment.id, 'c2');
});

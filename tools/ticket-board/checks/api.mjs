import http from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBoard } from '../server.mjs';

test('API persists audited upserts and concurrent patches, rejects invalid writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ticket-board-'));
  const storePath = join(dir, 'tickets.json');
  let server;
  const start = async () => {
    server = createBoard({ storePath });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${server.address().port}`;
  };
  const stop = () => new Promise(resolve => server.close(resolve));
  let base = await start();
  const request = async (path, method = 'GET', body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const ticket = { id: 'UXR-TEST-SLUG-01', title: 'UX Research: test', priority: 'P0', role: 'qa', status: 'backlog', description: 'smoke test' };
  try {
    const created = await request('/api/tickets', 'POST', ticket);
    assert.equal(created.status, 201);
    assert.equal(created.data.stage, 'UXR');
    assert.equal(created.data.history.length, 5);
    assert(created.data.history.every(h => h.from === null));
    assert.equal((await request('/api/tickets', 'POST', ticket)).data.history.length, 5);
    await Promise.all([
      request('/api/tickets/' + ticket.id, 'PATCH', { status: 'in_progress' }),
      request('/api/tickets/' + ticket.id, 'PATCH', { worktree_path: '/tmp/fleet' }),
    ]);
    const unicode = Buffer.from(JSON.stringify({ description: 'café ✈️' }));
    const split = unicode.indexOf(Buffer.from('é')) + 1;
    await new Promise((resolve, reject) => {
      const req = http.request(base + '/api/tickets/' + ticket.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' } }, res => {
        res.resume();
        res.on('end', () => res.statusCode === 200 ? resolve() : reject(new Error('Unicode patch failed')));
      });
      req.on('error', reject);
      req.write(unicode.subarray(0, split));
      setTimeout(() => req.end(unicode.subarray(split)), 20);
    });
    assert.equal((await request('/api/tickets/' + ticket.id)).data.description, 'café ✈️');
    const changed = (await request('/api/tickets/' + ticket.id)).data;
    assert.equal(changed.status, 'in_progress');
    assert.equal(changed.worktree_path, '/tmp/fleet');
    assert.deepEqual(changed.history.slice(0, 5), created.data.history);
    assert(changed.history.some(h => h.field === 'status' && h.from === 'backlog' && h.to === 'in_progress'));
    assert.equal((await request('/api/tickets?status=backlog')).data.length, 0);
    assert.equal((await request('/api/tickets?status=in_progress')).data.length, 1);
    for (const patch of [{ status: 'unknown' }, { history: [] }, { id: 'other' }, { stage: 'DEV' }, { title: 4 }, null, []]) {
      assert.equal((await request('/api/tickets/' + ticket.id, 'PATCH', patch)).status, 400);
    }
    assert.equal((await request('/api/tickets/absent', 'PATCH', { status: 'done' })).status, 404);
    assert.equal((await request('/api/tickets?status=invalid')).status, 400);
    assert.equal((await request('/api/tickets', 'POST', { id: 'x' })).status, 400);
    const crossOrigin = await fetch(base + '/api/tickets', { method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: JSON.stringify(ticket) });
    assert.equal(crossOrigin.status, 403);
    const badJson = await fetch(base + '/api/tickets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
    assert.equal(badJson.status, 400);
    await stop();
    base = await start();
    assert.deepEqual((await request('/api/tickets/' + ticket.id)).data, changed);
    assert.equal(JSON.parse(readFileSync(storePath, 'utf8')).length, 1);
    await request('/api/tickets', 'POST', { ...ticket, status: 'done' });
    assert.equal((await request('/api/tickets/' + ticket.id)).data.worktree_path, '/tmp/fleet');
    assert.equal((await request('/api/tickets/' + ticket.id, 'PATCH', { worktree_path: null })).data.worktree_path, null);
    for (const prefix of ['UXD', 'UXR', 'UXDES', 'UI', 'DEV', 'TEST', 'RETRY', 'FIX', 'AUDIT']) {
      const result = await request('/api/tickets', 'POST', { ...ticket, id: `${prefix}-CHECK-01` });
      assert.equal(result.data.stage, prefix === 'AUDIT' ? 'OTHER' : prefix);
    }
  } finally { await stop(); rmSync(dir, { recursive: true, force: true }); }
});

test('corrupt store fails startup without overwriting data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ticket-board-'));
  const storePath = join(dir, 'tickets.json');
  try {
    writeFileSync(storePath, '{broken');
    assert.throws(() => createBoard({ storePath }));
    assert.equal(readFileSync(storePath, 'utf8'), '{broken');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

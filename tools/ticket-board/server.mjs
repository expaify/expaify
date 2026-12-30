import http from 'node:http';
import { readFileSync, mkdirSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
export const statuses = ['backlog', 'in_progress', 'blocked', 'done'];
const fields = ['title', 'priority', 'role', 'status', 'description', 'worktree_path'];
const stage = id => /^(UXDES|UXD|UXR|UI|DEV|TEST|RETRY|FIX)-/.exec(id)?.[1] ?? 'OTHER';
const fail = (status, message) => Object.assign(new Error(message), { status });

export function createBoard({ storePath = join(root, 'data/tickets.json') } = {}) {
  let tickets = new Map();
  try {
    const stored = JSON.parse(readFileSync(storePath, 'utf8'));
    if (!Array.isArray(stored) || stored.some(t => typeof t.id !== 'string' || !statuses.includes(t.status) || !Array.isArray(t.history))) throw new Error('Invalid ticket store');
    tickets = new Map(stored.map(t => [t.id, t]));
    if (tickets.size !== stored.length) throw new Error('Duplicate IDs in ticket store');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }

  function persist(next) {
    mkdirSync(dirname(storePath), { recursive: true });
    const temporary = `${storePath}.${process.pid}.tmp`;
    let fd;
    try {
      fd = openSync(temporary, 'wx', 0o600);
      writeFileSync(fd, JSON.stringify([...next.values()], null, 2) + '\n');
      fsyncSync(fd);
      closeSync(fd); fd = undefined;
      renameSync(temporary, storePath);
    } finally {
      if (fd !== undefined) closeSync(fd);
      try { unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  const expose = (ticket, history = true) => {
    const { history: log, ...row } = ticket;
    return { ...row, stage: stage(row.id), ...(history ? { history: log } : {}) };
  };
  return http.createServer(async (req, res) => {
    const send = (status, value, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'" });
      res.end(type === 'application/json' ? JSON.stringify(value) : value);
    };
    try {
      // Reject browser requests originating from other sites, even on localhost.
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) throw fail(403, 'Cross-origin requests are not allowed');
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && ['/', '/board.js', '/style.css'].includes(url.pathname)) {
        const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        return send(200, readFileSync(join(root, 'public', file)), file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
      }
      const match = /^\/api\/tickets(?:\/([^/]+))?$/.exec(url.pathname);
      if (!match) throw fail(404, 'Not found');
      let id;
      try { id = match[1] && decodeURIComponent(match[1]); } catch { throw fail(400, 'Invalid ticket ID'); }
      if (req.method === 'GET') {
        if (id) {
          if (!tickets.has(id)) throw fail(404, 'Ticket not found');
          return send(200, expose(tickets.get(id)));
        }
        const status = url.searchParams.get('status');
        if (status !== null && !statuses.includes(status)) throw fail(400, 'Invalid status');
        return send(200, [...tickets.values()].filter(t => status === null || t.status === status).map(t => expose(t, false)));
      }
      if (!((req.method === 'POST' && !id) || (req.method === 'PATCH' && id))) throw fail(405, 'Method not allowed');
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw fail(415, 'Use Content-Type: application/json');
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 131072) throw fail(413, 'Body exceeds 128 KiB');
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      let body;
      try { body = JSON.parse(raw); } catch { throw fail(400, 'Invalid JSON'); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'Body must be an object');
      const post = req.method === 'POST';
      if (Object.keys(body).some(key => !fields.includes(key) && !(post && key === 'id'))) throw fail(400, 'Unknown or read-only field');
      if (post) {
        id = body.id;
        if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(id)) throw fail(400, 'Invalid ticket ID');
        if (fields.filter(f => f !== 'worktree_path').some(f => !(f in body))) throw fail(400, 'Missing required fields');
      }
      for (const key of fields) {
        if (!(key in body)) continue;
        if (key === 'worktree_path' && body[key] === null) continue;
        if (typeof body[key] !== 'string' || (key !== 'description' && !body[key].trim())) throw fail(400, `Invalid ${key}`);
      }
      if ('status' in body && !statuses.includes(body.status)) throw fail(400, 'Invalid status');
      const previous = tickets.get(id);
      if (!post && !previous) throw fail(404, 'Ticket not found');
      const timestamp = new Date().toISOString();
      const changes = fields.filter(f => f in body && body[f] !== (previous?.[f] ?? null)).map(field => ({ timestamp, field, from: previous?.[field] ?? null, to: body[field] }));
      const ticket = { ...(previous ?? { id, created_at: timestamp, worktree_path: null }), ...Object.fromEntries(fields.filter(f => f in body).map(f => [f, body[f]])), updated_at: changes.length ? timestamp : previous?.updated_at ?? timestamp, history: [...(previous?.history ?? []), ...changes] };
      const next = new Map(tickets).set(id, ticket);
      persist(next); // Synchronous commit prevents overlapping requests from losing updates.
      tickets = next;
      send(previous ? 200 : 201, expose(ticket));
    } catch (error) {
      if (!error.status) console.error('Ticket board request failed:', error.message);
      if (!res.headersSent) send(error.status ?? 500, { error: error.status ? error.message : 'Unable to save or read tickets' });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const server = createBoard();
  server.listen(3001, '127.0.0.1', () => console.log('Ticket board: http://localhost:3001 (loopback only)'));
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
}

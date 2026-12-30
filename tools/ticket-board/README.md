# Fleet ticket board

Standalone, dependency-free local tracker. Requires Node.js 20+. It does not use Next.js or participate in the product build/deploy.

## Start and check

From the repo root:

```sh
cd tools/ticket-board
npm install
npm start
```

Open <http://localhost:3001/>. Confirm the API with `curl http://localhost:3001/api/tickets`. The server binds only to `127.0.0.1:3001`. Stop with Ctrl-C. A port conflict fails startup; it never silently chooses another port.

**Today, nothing auto-starts this service.** Start it before dispatching pipeline agents. To keep it alive after closing your terminal, run from `tools/ticket-board/`:

```sh
mkdir -p data
nohup node server.mjs > data/server.log 2>&1 < /dev/null &
echo $! > data/server.pid
```

Check the API after starting; inspect `data/server.log` if it fails. To stop, verify `ps -p "$(cat data/server.pid)" -o command=` shows this board's `node server.mjs`, then run `kill "$(cat data/server.pid)"`. PID files can become stale. Run only one process per store.

This survives terminal closure, **not a reboot or process crash**. Restart it with the same command after login/reboot or failure. For automatic login startup, a user-managed macOS launchd LaunchAgent can run the absolute Node executable and absolute `server.mjs` path with `RunAtLoad` and `KeepAlive`; no launch agent is installed by this package.

## API

All responses are JSON except the static dashboard. Send `Content-Type: application/json` for writes (maximum body 128 KiB). No auth, external calls, or CORS access. Requests from other browser origins are rejected.

- `POST /api/tickets`: upsert by `id`; requires string `id`, `title`, `priority`, `role`, `status`, `description`. Optional `worktree_path` is a nonempty string or `null`. Omitted worktree paths are preserved on existing tickets. Returns 201 for creation, 200 for update.
- `GET /api/tickets`: array of tickets without history. Optional `?status=backlog` (or another valid status) filters results.
- `GET /api/tickets/:id`: ticket with its complete history; 404 if missing.
- `PATCH /api/tickets/:id`: partial update of any writable field except `id`. Returns the updated ticket with history; 404 if missing. Use `worktree_path: null` to clear an assignment.

Closed status enum: `backlog` (queued), `in_progress` (being worked), `blocked` (cannot proceed), `done` (completed). Any transition between these states is allowed; the board records changes, it does not enforce pipeline prerequisites.

Stage is derived from the ID prefix: `UXD`, `UXR`, `UXDES`, `UI`, `DEV`, `TEST`, `RETRY`, `FIX`. Unrecognized prefixes display `OTHER` so legacy tickets can still be stored. Stage is never accepted as a writable field. IDs use letters, digits, underscores and hyphens, start with a letter or digit, and are at most 200 characters. Priority and role remain free-form strings for compatibility.

The server owns `created_at`, `updated_at`, and `history`. Each changed field appends `{timestamp, field, from, to}` with UTC ISO timestamps. Creation records initial writable fields with `from: null`. Unchanged values produce no history entry and do not advance `updated_at`. Prior history cannot be changed through the API. Unknown/read-only fields, invalid JSON, and invalid statuses return 400 with `{error: "..."}`. Unsupported methods return 405; incorrect content types 415; oversized bodies 413.

Existing handoff calls work unchanged:

```sh
curl -s -X POST http://localhost:3001/api/tickets -H "Content-Type: application/json" \
  -d '{"id":"UXR-TEST-SLUG-01","title":"UX Research: test","priority":"P0","role":"qa","status":"backlog","description":"smoke test"}'
curl -s -X PATCH http://localhost:3001/api/tickets/UXR-TEST-SLUG-01 \
  -H "Content-Type: application/json" -d '{"status":"in_progress"}'
```

## Dashboard and storage

Four status columns poll every 2.5 seconds. Select a card (or focus it and press Enter/Space) for full description and timestamped history. Expanded cards stay open across refreshes and status moves. Failed refreshes retain the last loaded board and show a disconnected message. Layout uses four columns on desktop, two on medium screens, and one on phones.

`data/tickets.json` is resolved relative to this package, independent of the working directory. Each mutation writes and fsyncs a temporary file and atomically renames it before returning success. Writes are serialized in one Node process; failures leave the in-memory board unchanged. Invalid existing JSON stops startup rather than resetting the board. The audit log is append-only through the API, not tamper-proof against someone editing local files. Back up `data/tickets.json` to retain records when replacing a clone or worktree. Data and logs are gitignored; a clean clone starts empty.

Run the isolated API/persistence tests with `npm test` in this directory. They use temporary stores and do not modify the live board.

# DEV-TICKET-BOARD-01 verification

Executed on 2026-12-30 in the assigned worktree.

1. Installed this package with `npm install` and started it with `npm start` on an empty data store. No dependencies were installed. Server listened on loopback port 3001.
2. Executed the exact AGENTS.md example curl with `UXR-TEST-SLUG-01`. Received a created ticket with derived stage `UXR`. Headless Google Chrome loaded the live dashboard, found the card in Backlog, clicked it, and verified all five initial writable-field history entries.
3. Sent a real PATCH setting `status` to `in_progress`. After 2.8 seconds, Chrome found the card in In progress, still expanded, with six history entries including `backlog → in_progress`. Captured and visually inspected desktop (1280px) and mobile (375px) screenshots; both fit without horizontal overflow.
4. Stopped the server and restarted it from disk. Compared the full GET detail response with the response saved before shutdown using deep equality: ticket fields, timestamps, and all six history entries survived unchanged. Left the service running in a detached process; no startup automation was installed.

Checks:

- Package `npm test`: 2 tests passed, covering upsert/no-op behavior, audit preservation, concurrent patches, split UTF-8 request chunks, filtering, rejected inputs/read-only fields, stage derivation, restart persistence, and corrupt-store startup refusal.
- Repo `npx tsc --noEmit --incremental false`: exit 0.
- Repo `npm test -- --passWithNoTests`: exit 0; 170 suites passed, 1 skipped; 1,824 tests passed, 7 skipped. Jest reported a worker shutdown/open-handle warning.
- Independent agent reviewed the implementation. Its UTF-8 chunk-decoding finding was fixed and regression-tested.

The command runner reaps ordinary shell background jobs; the final running instance was launched with Python `subprocess.Popen(..., start_new_session=True)`. The README's `nohup` instructions are for a normal user terminal. Runtime JSON/log/PID files are ignored by Git. No product files, root configuration, AGENTS.md, or deploy workflow were changed.

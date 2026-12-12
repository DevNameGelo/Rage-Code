---
name: backend-api
description: Build backend APIs and servers (Node/Express/Fastify or Python/FastAPI) with validation, auth, database, tests and deployment notes. Use for any API, server, database, webhook or bot-backend request.
---
# Backend / API

## Pick
Node + Express/Fastify (same language as the front end, easy for JS users) or Python + FastAPI (typed, auto docs at `/docs`). SQLite for small/local, Postgres for production.

## Skeleton (Node, ESM)
```js
import express from 'express';
import { z } from 'zod';
const app = express();
app.use(express.json({ limit: '100kb' }));
const Todo = z.object({ title: z.string().min(1).max(200) });
app.get('/health', (_req, res) => res.json({ ok: true }));
app.post('/api/todos', (req, res) => {
  const p = Todo.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: p.error.flatten() });
  // ...save...
  res.status(201).json({ id: 1, ...p.data });
});
app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ error: 'Internal error' }); });
app.listen(process.env.PORT || 3000, '0.0.0.0');
```

## Rules
- Validate every input (zod / pydantic). Return consistent JSON errors and correct status codes.
- Parameterized queries only; never string-concatenate SQL.
- Auth: sessions (httpOnly, secure, sameSite cookies) or JWT with short expiry; hash passwords with argon2/bcrypt; rate-limit login; never log secrets.
- CORS: allow only the known front-end origin. Helmet-style security headers.
- Config via environment variables; ship `.env.example`, never commit `.env`.
- Pagination for lists, idempotency for payments/webhooks (verify signatures).
- Structured logs, `/health`, graceful shutdown.

## Tests and verify
1. Write tests with `node:test`/`supertest` or `pytest` + `httpx` for each route (happy path, validation error, auth failure).
2. `start_process` the server, then `run_command curl -s localhost:3000/health`; or `web_fetch`/`browser` for UI integration.
3. Report endpoints as a table (method, path, body, response) and how to run it.

## Deploy
Dockerfile (multi-stage, non-root user) or a Procfile; set `PORT`; migrations run at start; backups for the DB volume.

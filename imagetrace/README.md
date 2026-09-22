# ImageTrace

Finds where an uploaded image (or modified versions of it) appears on publicly accessible pages
**indexed by the providers ImageTrace integrates**. It does not search the entire internet.

See `../ARCHITECTURE.md` for the design.

## Prerequisites

Node 24+, pnpm 12+, Docker Desktop (running).

## First-time setup

```bash
pnpm install
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
pnpm infra:up               # Postgres (host port 5433) + Redis (6379)
pnpm db:migrate             # apply migrations
pnpm db:generate            # generate Prisma client
```

## Run

```bash
pnpm dev                    # web (http://localhost:3000) + worker
```

Health check: http://localhost:3000/api/health

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Layout

| Path | Purpose |
|---|---|
| `apps/web` | Next.js UI + API route handlers |
| `apps/worker` | BullMQ worker process (all outbound work) |
| `packages/db` | Prisma schema, migrations, client |
| `packages/shared` | Zod schemas, DTOs, typed errors (browser-safe) |
| `packages/core` | Server-only domain logic (providers, imaging, fetch, extraction, AI) |
| `packages/config` | Env validation and logger |

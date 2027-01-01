# Lazity

AI-powered social media automation. Send an idea, photo or video via **Telegram or WhatsApp** → get platform-specific captions → edit/approve → publish now or schedule.

## Architecture

npm-workspaces monorepo. **The engine (`@lazity/core`) knows nothing about Telegram or WhatsApp.** Every interface — Telegram, WhatsApp, or a web/desktop app later — is a thin shell that calls the same core functions.

```
lazity/
├── apps/                    # Things you run (interfaces + processes)
│   ├── bot/                 # Telegram interface (Telegraf)
│   ├── whatsapp/            # WhatsApp interface + QR/Pairing-Code connector (Baileys v7)
│   ├── worker/              # Background publisher + scheduler (BullMQ)
│   ├── (web/)               # future: Next.js / API server → imports @lazity/core
│   └── (desktop/)           # future: Electron / Tauri       → imports @lazity/core
└── packages/                # Shared libraries
    ├── config/              # env validation (zod) + logger (pino)
    ├── db/                  # Prisma schema + client
    └── core/                # THE ENGINE
        └── src/
            ├── ai/          # BYOK: OpenAI / Claude adapters + encrypted per-user keys
            ├── style/       # personal writing-style config
            ├── media/       # validation + Backblaze B2 storage + video frame extraction
            ├── security/    # AES-256-GCM encryption for stored secrets
            ├── content/     # create content, generate/edit captions
            ├── accounts/    # connected social accounts
            ├── publishing/  # schedule/execute jobs, duplicate guard
            │   └── providers/   # Buffer + Zernio adapters behind one interface
            ├── queue/       # BullMQ queue helpers
            └── users/
```

```mermaid
flowchart LR
  TG[Telegram] --> BOT[apps/bot]
  WA[WhatsApp] --> WAAPP[apps/whatsapp]
  WEB["apps/web (future)"] -.-> CORE
  DESK["apps/desktop (future)"] -.-> CORE
  BOT --> CORE[packages/core]
  WAAPP --> CORE
  CORE --> DB[(Postgres)]
  CORE --> Q[(Redis / BullMQ)]
  Q --> WORKER[apps/worker]
  WORKER --> CORE
  WORKER -- "Redis pub/sub" --> WAAPP
  CORE --> BUF[Buffer API]
  CORE --> ZER[Zernio API]
  CORE --> B2[(Backblaze B2)]
  CORE --> AI["User's AI: OpenAI / Claude"]
```

### Bring your own AI key
No server-side AI key. Each user runs `/setai openai sk-...` or `/setai claude sk-ant-...` (optional 3rd arg = model). The key is verified with a cheap API call, encrypted with AES-256-GCM (`ENCRYPTION_KEY`), and the bot deletes the message containing it. Adding another model vendor = one adapter in `packages/core/src/ai/providers/`.

### Media storage (Backblaze B2)
Only the object **key** is stored in the DB. URLs are generated when needed (AI analysis, publish time), so private buckets work and scheduled posts never carry expired links. Videos get a frame extracted with bundled ffmpeg so the AI can "see" them.

### Reliability guarantees
- **No duplicate posts**: one `PublishingJob` per (content, platform) enforced by a DB unique constraint; the worker atomically claims `SCHEDULED → PROCESSING` so only one attempt runs; Zernio gets an `Idempotency-Key`.
- **Per-platform isolation**: each platform is its own job with its own status.
- **Retries**: 429/5xx/network errors retry with exponential backoff (5 attempts); 4xx fail immediately.
- **Scheduling survives restarts**: jobs live in Redis (AOF persisted) and Postgres; the worker re-queues any `SCHEDULED` job missing from Redis every 5 minutes.

## Setup

```bash
npm install
cp .env.example .env            # fill in tokens
npm run infra:up                # Postgres + Redis in Docker
npm run db:migrate              # create tables
npm run dev:bot                 # terminal 1 (Telegram)
npm run dev:wa                  # terminal 2 (WhatsApp — pair at http://localhost:3001)
npm run dev:worker              # terminal 3 (Background publisher)
```

Then in Telegram:
1. `/start`
2. Set your AI key: `/setai claude sk-ant-...` (or `/setai openai sk-...`)
3. Connect accounts: `/addaccount instagram <bufferChannelId>` · `/addaccount linkedin <zernioAccountId>`
4. Send an idea or a photo.

## Adding a new provider
1. Create `packages/core/src/publishing/providers/foo.provider.js` extending `PublishingProvider`.
2. `registerProvider(new FooProvider())` in `providers/index.js`.
3. `/addaccount <platform> <id> foo`. Nothing else changes.

## Adding a web or desktop app
Create `apps/web` (or `apps/desktop`) with `"@lazity/core": "*"` as a dependency and call e.g. `content.createContent()`, `content.generateCaptions()`, `publishing.schedulePublishing()`. Add an auth method next to `users.findOrCreateByTelegram`.

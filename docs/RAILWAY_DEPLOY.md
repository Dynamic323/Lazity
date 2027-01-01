# Deploying Lazity on Railway

Lazity ships with a single production [Dockerfile](../Dockerfile), [railway.toml](../railway.toml), and process launcher [scripts/start.js](../scripts/start.js) so you can deploy **either as one all-in-one Railway service** (cheapest for personal use) or **split into separate services** (`bot`, `worker`, `whatsapp`) later.

---

## 1. Create the Railway Project

1. Push this repo to GitHub.
2. In Railway, click **New Project → Deploy from GitHub repo** and pick your `Lazity` repo.
3. Click **+ New → Database → Add PostgreSQL**.
4. Click **+ New → Database → Add Redis**.

---

## 2. Configure Environment Variables on the Lazity Service

Open your Lazity service → **Variables** tab → add:

### Infrastructure (link directly to Railway's managed plugins)
| Variable | Value |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `REDIS_URL` | `${{Redis.REDIS_URL}}` |
| `NODE_ENV` | `production` |
| `TIMEZONE` | `Africa/Lagos` *(or your IANA timezone)* |
| `ENCRYPTION_KEY` | 64-char hex key (`openssl rand -hex 32`) — **keep a backup! Changing it invalidates saved AI & WhatsApp keys.** |

### What to Run (`LAZITY_ROLE`)
| Variable | Value |
|---|---|
| `LAZITY_ROLE` | `all` *(runs Worker + Telegram if token set + WhatsApp if enabled)* |
| `ENABLE_WHATSAPP` | `true` *(set `false` or omit if you only want Telegram right now)* |

> **Scaling later:** You can create 3 separate Railway services pointing at the same repo and set `LAZITY_ROLE=bot`, `LAZITY_ROLE=worker`, and `LAZITY_ROLE=whatsapp`.

### Channels
| Variable | Value |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Your `@BotFather` token |
| `TELEGRAM_ALLOWED_USER_IDS` | Your numeric Telegram user ID |
| `WHATSAPP_MODE` | `dedicated` *(separate bot number, recommended)* or `self` *(Message Yourself)* |
| `WHATSAPP_ALLOWED_NUMBERS` | Your international phone number digits, e.g. `2348012345678` |
| `WHATSAPP_PAIR_SECRET` | **Recommended when WhatsApp is enabled!** Random secret password to lock the public pairing page (`https://your-app.up.railway.app/?token=YOUR_SECRET`) |

### Media Storage (Backblaze B2) & Publishing Providers
| Variable | Value |
|---|---|
| `B2_KEY_ID` | Your Backblaze B2 Application Key ID |
| `B2_APPLICATION_KEY` | Your Backblaze B2 Application Key |
| `B2_BUCKET` | Your bucket name (e.g. `lazity`) |
| `B2_REGION` | Region matching your key prefix (e.g. `us-east-005`) |
| `B2_ENDPOINT` | `https://s3.us-east-005.backblazeb2.com` |
| `BUFFER_API_KEY` | Your Buffer personal API key |
| `ZERNIO_API_KEY` | *(Optional)* Your Zernio API key |

*(Leave `B2_PUBLIC_URL` unset so Lazity uses fresh signed S3 URLs automatically.)*

---

## 3. Deploy & Verify

1. Railway automatically detects [railway.toml](../railway.toml) and builds [Dockerfile](../Dockerfile).
2. On startup, `scripts/start.js`:
   - Automatically runs `prisma migrate deploy` against Railway PostgreSQL.
   - Boots the enabled services (`worker`, `bot`, `whatsapp`).
   - Serves `/health` on Railway's `$PORT` so Railway's healthcheck turns green.
3. If `ENABLE_WHATSAPP=true`:
   - In Railway → service **Settings → Networking**, click **Generate Domain**.
   - Open `https://<your-domain>/?token=<WHATSAPP_PAIR_SECRET>` and scan the QR code or enter your phone pairing code.
   - Your Baileys session is saved encrypted in Railway PostgreSQL, so it survives redeploys automatically!

# WhatsApp Connector & Bot Engine Deep-Dive (`rea-Wa-bot`)

> Technical reference from studying `~/Desktop/rea-Wa-bot` (`asamake-scan` + `asamake`) so we can reuse its WhatsApp connection, session handling, and messaging architecture inside **Lazity** alongside the Telegram bot.

---

## Table of Contents

1. [High-Level Architecture](#1-high-level-architecture)
2. [How the WhatsApp Connector Works (`asamake-scan`)](#2-how-the-whatsapp-connector-works-asamake-scan)
   - [WebSocket Pairing Protocol](#21-websocket-pairing-protocol)
   - [QR Code vs. Pairing Code Flows](#22-qr-code-vs-pairing-code-flows)
   - [Handshake Reconnects (`515` & `405`)](#23-handshake-reconnects-515--405)
   - [Full-Folder Session Capture & The Signal Ratchet Rule](#24-full-folder-session-capture--the-signal-ratchet-rule)
   - [Encryption, Storage & Retrieval API](#25-encryption-storage--retrieval-api)
3. [How the Bot Engine Connects & Stays Alive (`asamake`)](#3-how-the-bot-engine-connects--stays-alive-asamake)
   - [Boot & Session Restoration](#31-boot--session-restoration)
   - [Baileys Socket Configuration](#32-baileys-socket-configuration)
   - [Reconnect & Backoff Lifecycle](#33-reconnect--backoff-lifecycle)
4. [How Receiving Messages Works](#4-how-receiving-messages-works)
   - [Event Pipeline (`messages.upsert`)](#41-event-pipeline-messagesupsert)
   - [Unwrapping Nested WhatsApp Messages](#42-unwrapping-nested-whatsapp-messages)
   - [Extracting Text & Button Taps](#43-extracting-text--button-taps)
   - [Baileys v7 LID ↔ Phone Number Identity Resolution](#44-baileys-v7-lid--phone-number-identity-resolution)
   - [`MessageContext`, Quoting & Downloading Media](#45-messagecontext-quoting--downloading-media)
   - [In-Memory Message Store (`getMessage`)](#46-in-memory-message-store-getmessage)
5. [How Sending Messages Works](#5-how-sending-messages-works)
   - [Text, Replies, Edits, Deletes, Reactions & Presence](#51-text-replies-edits-deletes-reactions--presence)
   - [Sending Media (Images, Videos, Audio, Stickers)](#52-sending-media-images-videos-audio-stickers)
   - [Interactive Native-Flow Buttons & Lists](#53-interactive-native-flow-buttons--lists)
6. [Bugs, Security Issues & Gotchas Found in `rea-Wa-bot`](#6-bugs-security-issues--gotchas-found-in-rea-wa-bot)
7. [Blueprint: Plugging This Into Lazity](#7-blueprint-plugging-this-into-lazity)

---

## 1. High-Level Architecture

`rea-Wa-bot` uses **`@whiskeysockets/baileys` `7.0.0-rc.6`** (WhatsApp Web multi-device protocol over WebSockets — no official Meta Business API required) and splits responsibilities into **two separate apps**:

| App | Location | Stack | Role |
|---|---|---|---|
| **Scanner / Connector** | `asamake-scan/` | Express 5, `ws`, React 19 + Vite, MongoDB (Mongoose), Baileys | Generates WhatsApp linked-device sessions via QR code or 8-digit phone pairing code, encrypts the auth state, and serves it under a `SESSION_ID` (`ASM_...`). |
| **Bot Engine** | `asamake/` | Node ESM, Baileys, Sequelize (SQLite/Postgres), NodeCache, PM2 | Restores the session from `SESSION_ID` (or local `./auth`), opens the persistent Baileys socket, normalizes incoming events into a rich `MessageContext`, routes commands/AI, and sends replies. |

```mermaid
sequenceDiagram
  autonumber
  participant User as User (Browser + WhatsApp Phone)
  participant Scan as asamake-scan (Express + WS)
  participant DB as MongoDB (Encrypted Sessions)
  participant WA as WhatsApp Servers
  participant Bot as asamake (Bot Engine)

  User->>Scan: WS connect /ws -> { type: "start-qr" | "start-pair" }
  Scan->>WA: makeWASocket() with temp authDir
  WA-->>Scan: QR string (or requestPairingCode -> 8-char code)
  Scan-->>User: WS { type: "qr" | "pair-code" }
  User->>WA: Scans QR / enters pairing code on phone
  WA-->>Scan: connection: "close" (515 restartRequired)
  Scan->>WA: Reconnects with saved temp authDir
  WA-->>Scan: connection: "open"
  Scan->>WA: Sends SESSION_ID + welcome msg to selfJid
  Note over Scan: Waits 1.5s, then reads ALL .json files in authDir
  Scan->>DB: AES-256-GCM encrypt({ version: 2, files }) -> save(ASM_xxx)
  Scan-->>User: WS { type: "connected", sessionId }
  Scan->>Scan: Closes temp socket & deletes temp authDir

  Bot->>Scan: GET /api/session/ASM_xxx
  Scan->>DB: Fetch & decrypt session
  Scan-->>Bot: { version: 2, files, creds }
  Bot->>Bot: Writes auth files to ./auth/
  Bot->>WA: makeWASocket() using ./auth/ -> stays online 24/7
```

---

## 2. How the WhatsApp Connector Works (`asamake-scan`)

Source files:
- `asamake-scan/server.js` — Express HTTP API + WebSocket server + Baileys pairing orchestrator
- `asamake-scan/lib/encryption.js` — AES-256-GCM encryption/decryption
- `asamake-scan/lib/sessionStore.js` — MongoDB storage with TTL auto-expiry
- `asamake-scan/src/pages/Scanner.jsx`, `QRView.jsx`, `PairView.jsx`, `SessionResult.jsx` — React UI

### 2.1 WebSocket Pairing Protocol

The frontend opens a WebSocket to `/ws` (`ws://` or `wss://` on the same host). Each WebSocket connection owns at most one active pairing attempt tracked in `activeSessions = new Map()` (`{ sock, authDir, timeout, done }`).

**Client → Server messages:**
| `type` | Payload | Action |
|---|---|---|
| `start-qr` | `{ type: 'start-qr' }` | Starts a fresh pairing session in QR mode |
| `start-pair` | `{ type: 'start-pair', phone: '2348...' }` | Starts a fresh pairing session in phone-number pairing-code mode |

**Server → Client messages:**
| `type` | Payload | Meaning |
|---|---|---|
| `status` | `{ type: 'status', message }` | Live progress text shown in `StatusBar` |
| `qr` | `{ type: 'qr', data: 'data:image/png;base64,...' }` | Rendered QR image; fires repeatedly as WhatsApp rotates the QR token |
| `pair-code` | `{ type: 'pair-code', code: 'ABCD1234' }` | 8-character pairing code (UI formats as `ABCD - 1234`) |
| `connected` | `{ type: 'connected', sessionId, name, number }` | Pairing succeeded and session is saved |
| `error` | `{ type: 'error', message }` | Terminal failure or 180s timeout |

Every session has a **3-minute hard timeout (`180_000 ms`)**, and closing the browser tab triggers `ws.on('close') → cleanupSession(ws)`, which tears down the temporary Baileys socket and deletes `auth/auth_<clientId>`.

### 2.2 QR Code vs. Pairing Code Flows

Inside `connectBaileys(ws, authDir, mode, phone)`:
1. Initializes `useMultiFileAuthState(authDir)` and `fetchLatestBaileysVersion()`.
2. Creates a socket with `browser: Browsers.macOS('Chrome')`, `printQRInTerminal: false`, and `makeCacheableSignalKeyStore(state.keys, silentLogger)`.
3. Attaches `sock.ev.on('creds.update', saveCreds)` so every credential/key mutation flushes to `authDir`.
4. **In QR mode:** `connection.update` emits `{ qr }`. The server encodes it with `QRCode.toDataURL(qr, { width: 300, margin: 2 })` and pushes it over WS.
5. **In Pairing Code mode:** When `!sock.authState.creds.registered`, the server schedules `sock.requestPairingCode(cleanPhone)` inside a **`setTimeout(..., 5000)`** *outside* the `connection.update` listener.
   - **Why the 5-second delay?** Calling `requestPairingCode` immediately or inside `connection.update` races with Baileys' WebSocket noise handshake and frequently fails. Waiting for the socket to finish initial handshake stabilizes code generation.
   - **Phone format:** International digits only — no `+`, spaces, or dashes (`phone.replace(/[^0-9]/g, '')`).

### 2.3 Handshake Reconnects (`515` & `405`)

Right after the user scans the QR code or enters the pairing code on their phone, WhatsApp **intentionally closes the connection** with:
- **`515` (`DisconnectReason.restartRequired`)** — normal end of initial pairing handshake.
- **`405`** — temporary server-side rejection during pairing.

When `connection === 'close'` receives `515` or `405`, `server.js`:
1. Calls `sock.end()`.
2. Waits **3 seconds** (for `515`) or **5 seconds** (for `405`).
3. Calls `connectBaileys(ws, authDir, mode, phone)` **reusing the exact same `authDir`**.

On this second connection, `creds.json` already contains the newly paired registration credentials, so WhatsApp transitions directly to `connection === 'open'`.

### 2.4 Full-Folder Session Capture & The Signal Ratchet Rule

This is the single most important engineering lesson in `asamake-scan/server.js`:

1. **Why `creds.json` alone is NOT a valid session:**
   During pairing, Baileys generates a batch of one-time Signal **pre-keys** and uploads their **public** halves to WhatsApp's servers. The matching **private** halves exist only in `pre-key-*.json` inside `authDir`. When a new contact messages the bot, WhatsApp serves them one of those uploaded public keys to encrypt the message. If the bot only restored `creds.json` without `pre-key-*.json`, it cannot decrypt those messages and fails permanently with **`Bad MAC`**.
   The same applies to:
   - `session-*.json` (active Signal ratchets per peer)
   - `identity-key-*.json` (peer identity keys)
   - `app-state-sync-key-*.json` (WhatsApp app state encryption keys)
   - `lid-mapping-*.json` (Baileys v7 LID ↔ Phone Number maps)

2. **Why the confirmation message MUST be sent BEFORE capturing the folder:**
   In `server.js`, once `connection === 'open'`:
   - Wait 2s for initial `creds.json` flush.
   - Generate `sessionId = "ASM_" + 8 random bytes (hex)`.
   - Send `sessionId` + welcome instructions to `selfJid = <userNumber>@s.whatsapp.net`.
   - Wait **1.5s** for `creds.update` to flush post-send Signal ratchet state to disk.
   - **Only then** call `readAuthFolder(authDir)` to read every `.json` file into `{ version: 2, files: { "creds.json": "...", "pre-key-1.json": "...", ... } }`.
   - Save to DB, notify the browser, and immediately close & delete the temporary socket/folder so it stops advancing the ratchet.

   > **Rule:** Never let two processes hold or mutate the same Baileys session simultaneously, and never send messages *after* snapshotting an auth folder.

### 2.5 Encryption, Storage & Retrieval API

- **Encryption (`lib/encryption.js`):**
  - Algorithm: `aes-256-gcm` with a 32-byte `ENCRYPTION_KEY` (64 hex chars).
  - Random **16-byte IV** + **16-byte GCM auth tag** + hex ciphertext concatenated into one hex string (`ivHex + tagHex + ciphertextHex`).
- **Storage (`lib/sessionStore.js`):**
  - MongoDB collection `sessions` (`{ sessionId, data, createdAt }`).
  - TTL index on `createdAt`: `expires: 604800` (**7 days**).
  - Guard checks payload size `< 15 MB` (MongoDB document limit is 16 MB; normal full-folder sessions are a few hundred KB).
- **Retrieval API (`GET /api/session/:id`):**
  - Returns `{ success: true, version, files, creds, incomplete }`.
  - Backward-compatible: legacy v1 sessions (only `creds.json`) are wrapped as `{ version: 1, files: { 'creds.json': ... }, incomplete: true }`.

---

## 3. How the Bot Engine Connects & Stays Alive (`asamake`)

Source files:
- `asamake/index.js` — Process crash guards + update check + entry
- `asamake/app.js` — Baileys socket setup, event wiring, reconnect loop, health HTTP server
- `asamake/lib/sessionLoader.js` — Fetches session from scanner API into `./auth`
- `asamake/config.js` — Env loader (`config.env`)

### 3.1 Boot & Session Restoration

1. `index.js` attaches `uncaughtException` and `unhandledRejection` handlers so transient network/WhatsApp errors log instead of killing the bot.
2. `startBot()` in `app.js` initializes the database, checks `config.SESSION_ID`, and calls `loadSessionFromId(config.SESSION_ID, './auth')`.
3. `loadSessionFromId`:
   - If `./auth/creds.json` already exists on disk, it skips fetching (uses the live local auth state, which is fresher than the initial snapshot!).
   - Otherwise, fetches `GET /api/session/:id` and writes auth state into `./auth/`. *(See [Section 6](#6-bugs-security-issues--gotchas-found-in-rea-wa-bot) — `sessionLoader.js` currently has a bug where it only writes `creds.json` instead of all `files`!)*
4. If no `SESSION_ID` is provided and `./auth/` is empty, Baileys emits `qr` events in `connection.update` and `app.js` prints a QR code directly in the terminal via `qrcode-terminal`.

### 3.2 Baileys Socket Configuration

`app.js` configures `makeWASocket(...)` with battle-tested settings for long-running bots:

```js
const sock = makeWASocket({
  version,                          // fetchLatestBaileysVersion() with hardcoded fallback
  auth: {
    creds: state.creds,
    keys: makeCacheableSignalKeyStore(state.keys, silentLogger), // in-memory Signal key cache
  },
  logger: pino({ level: 'silent' }),
  browser: Browsers.macOS('Desktop'),
  markOnlineOnConnect: config.MARK_ONLINE,
  syncFullHistory: false,           // skips heavy historical chat sync on boot
  cachedGroupMetadata: async (jid) => groupCache.get(jid) ?? undefined,
  getMessage,                       // required for Baileys retry & poll decryption
  msgRetryCounterCache,             // NodeCache (10m TTL) prevents infinite decryption retry loops
  connectTimeoutMs: 60_000,
  keepAliveIntervalMs: 30_000,      // WebSocket ping every 30s
  defaultQueryTimeoutMs: 30_000,
  retryRequestDelayMs: 500,
  maxMsgRetryCount: 3,
})
```

Key stability helpers wired right after creating `sock`:
- `sock.ev.on('creds.update', saveCreds)` — persists rotating Signal credentials continuously.
- `attachLidResolver(sock, AUTH_FOLDER)` — hooks `lid-mapping.update` for real-time LID resolution.
- **Group metadata caching:** On `connection === 'open'`, `sock.groupFetchAllParticipating()` pre-warms `groupCache` (10 min TTL). `group-participants.update` invalidates cache entries; `groups.update` refreshes them. Without `cachedGroupMetadata`, sending to groups repeatedly queries WhatsApp servers and triggers rate-limits/bans.
- **Health endpoint:** Starts a plain `http.createServer` on `PORT || 3000` responding `200 OK` (keeps PaaS platforms like Render/Fly happy).

### 3.3 Reconnect & Backoff Lifecycle

In `sock.ev.on('connection.update')` when `connection === 'close'`:
- Reads `code = lastDisconnect?.error?.output?.statusCode`.
- **`DisconnectReason.loggedOut` (401)** or **`DisconnectReason.badSession` (500):** Fatal — user unlinked the device or auth state is corrupted. Logs instructions to delete `./auth` and exits with code `1`.
- **All other disconnects (network drop, 515 restart, 408 timeout, 428 connection closed, etc.):**
  - Exponential backoff capped at **60 seconds**:
    ```js
    const delay = Math.min(3000 * Math.pow(2, retries - 1), 60_000)
    ```
  - Calls `setTimeout(startBot, delay)`. Resets `retries = 0` once `connection === 'open'` succeeds.
  - After `MAX_RETRIES = 999`, exits with code `0` so PM2/Docker restarts cleanly.

---

## 4. How Receiving Messages Works

Source files:
- `asamake/app.js` — Raw `messages.upsert` and `messages.update` listeners
- `asamake/src/handlers/messageHandler.js` — Logging, permission check, command & button dispatch
- `asamake/lib/Messages/Base.js` — Unwrapping, text extraction, media checks, `Base`, `Message`
- `asamake/lib/Messages/index.js` — `ReplyMessage` + `MessageContext` (composed via mixins)
- `asamake/lib/Functions/lidResolver.js` — Baileys v7 LID ↔ Phone Number resolver
- `asamake/lib/messageStore.js` — In-memory cache + `getMessage` hook

### 4.1 Event Pipeline (`messages.upsert`)

Every incoming WhatsApp message arrives in `sock.ev.on('messages.upsert', async ({ messages, type }) => ...)`:

```mermaid
flowchart TD
  A["messages.upsert ({ messages, type })"] --> B{"status@broadcast?"}
  B -- Yes --> B1[Status view / anti-delete] --> Z[continue]
  B -- No --> C["storeMessage(msg) (in-memory cache)"]
  C --> D{"protocolMessage? (delete/revoke)"}
  D -- Yes --> D1[handleAntiDelete] --> Z
  D -- No --> E{"type === 'notify'?"}
  E -- No --> Z
  E -- Yes --> F[Side handlers: activity, AFK, groupGuard, autoReact]
  F --> G{"READ_MESSAGES?"}
  G -- Yes --> G1["sock.readMessages([msg.key])"]
  G -- No --> H
  G1 --> H{"Blocked by groupGuard?"}
  H -- Yes --> Z
  H -- No --> I["messageHandler(sock, msg)"]
  I --> J["Extract text & check button tap vs PREFIX"]
  J --> K["Identity check via lidResolver + sudoManager"]
  K --> L["buildMessage() -> MessageContext"]
  L --> M["Execute command handler / Auto-AI fallback"]
```

Important detail on **`type`**:
- `type === 'notify'` = real-time incoming message.
- `type === 'append'` = historical messages synced on connect or sent from another device; ignored by command processing so the bot doesn't re-execute old messages on restart.

### 4.2 Unwrapping Nested WhatsApp Messages

Raw Baileys `msg.message` objects are frequently wrapped in 1 or more outer containers (disappearing chats, view-once media, documents with captions). Checking `msg.message.imageMessage` directly misses them!

`unwrapMessageContent(message)` in `lib/Messages/Base.js` iteratively strips wrapper keys:
- `ephemeralMessage`
- `viewOnceMessage`
- `viewOnceMessageV2`
- `viewOnceMessageV2Extension`
- `documentWithCaptionMessage`

If direct keys still aren't found, it runs a cycle-safe recursive search (`findNestedContent`) while explicitly **skipping `contextInfo`, `quotedMessage`, and `messageContextInfo`** so it never accidentally extracts a *quoted* message's payload as the current message's payload. It returns `{ content, isViewOnce }`.

### 4.3 Extracting Text & Button Taps

`getMessageText(msg)` runs on the unwrapped content and checks (in priority order):
1. **Native-flow button taps (`interactiveResponseMessage`):** parses `nativeFlowResponseMessage.paramsJson` and returns `params.id` (falling back to `body.text`).
2. **Plain / formatted text:** `conversation` → `extendedTextMessage.text`.
3. **Media captions:** `imageMessage.caption` → `videoMessage.caption` → `documentMessage.caption`.
4. **Legacy button/list replies:** `buttonsResponseMessage.selectedButtonId` → `listResponseMessage.singleSelectReply.selectedRowId` → `templateButtonReplyMessage.selectedId`.

In `messageHandler.js`, button taps bypass the command prefix requirement (`.` in Asamake), so tapping a button with `id: "publish_now"` routes directly as a command!

### 4.4 Baileys v7 LID ↔ Phone Number Identity Resolution

In **Baileys v7**, WhatsApp shifted primary user identifiers from Phone Number JIDs (**PN**, e.g. `2348100000000@s.whatsapp.net`) to privacy-preserving **Linked IDs (LID, e.g. `12345678901234@lid`)**. A user's messages in DMs or groups may arrive with a `@lid` JID even when your allowlist or DB stores their phone number.

`lib/Functions/lidResolver.js` solves this cleanly with a **3-tier bidirectional map**:
1. **Disk cache on startup (`loadLidMappings`):** Parses all `auth/lid-mapping-<pn>.json` and `auth/lid-mapping-<lid>_reverse.json` files written by Baileys into `lidToPhone` and `phoneToLids` Maps. Refreshes at most once per 30s on cache miss.
2. **Live socket events + message alt fields (`attachSocket` & `getMessageIdentityCandidates`):**
   - Subscribes to `sock.ev.on('lid-mapping.update')`.
   - Inspects Baileys v7's `msg.key.participantAlt` (groups) and `msg.key.remoteJidAlt` (DMs) on every incoming message. Whenever both a `@lid` and `@s.whatsapp.net` appear together, it immediately seeds the in-memory map — fixing the bug where a user fails auth checks before Baileys flushes the mapping file to disk.
3. **Canonical async fallback (`getPnForJid` / `getLidForJid` / `getPhoneForJid`):** Queries `sock.signalRepository.lidMapping.getPNForLID(jid)` / `getLIDForPN(jid)`.

**Permission matching pattern:** Never compare `msg.key.remoteJid === allowedPhone + '@s.whatsapp.net'`. Instead, collect **all** candidate digit IDs via `getMessageIdentityCandidates(msg)` and check if *any* candidate matches the allowed set.

### 4.5 `MessageContext`, Quoting & Downloading Media

`buildMessage(sock, msg, senderPhone)` creates a `MessageContext` (combining `Base`, `Message`, and media mixins):

- **Metadata fields:**
  - `message.jid` — Chat JID (`@s.whatsapp.net`, `@lid`, or `@g.us`)
  - `message.sender` — Sender JID (`participant` in groups, `jid` in DMs)
  - `message.isGroup`, `message.fromMe`, `message.owner`, `message.pushName`
  - `message.body` — Extracted text/caption/button ID
  - `message.type` — `'text' | 'image' | 'video' | 'audio' | 'sticker' | 'document' | 'location' | 'contact' | 'buttonResponse' | 'viewOnceImage' | ...`
  - `message.quoted` — A `ReplyMessage` wrapper if the user replied to a previous message (exposes `.body`, `.type`, `.sender`, `.id`, `.fromMe`, `.image`, `.video`, `.audio`, `.document`, `.text`).
- **Downloading media into a `Buffer`:**
  `message.download()` inspects `message.quoted ?? message`, unwraps it, and calls Baileys' `downloadMediaMessage(targetMsg, 'buffer', {}, { logger: silentLogger })`, returning a raw Node `Buffer`.
  - Mimetype is extracted via `getMediaMimetype(target)` (e.g. `image/jpeg`, `video/mp4`).
  - **Note for Lazity:** Unlike Telegram's 20 MB Bot API download cap, Baileys downloads encrypted WhatsApp media directly from WhatsApp's CDN with no 20 MB bot proxy limit (WhatsApp's own limits apply: ~16 MB–100 MB video / up to 2 GB document).

### 4.6 In-Memory Message Store (`getMessage`)

`lib/messageStore.js` caches the last **2,000 messages** for **10 minutes** keyed by `${remoteJid}:${id}` (including nested `quotedMessage` payloads).
Its primary protocol purpose is supplying `getMessage(key)` to `makeWASocket({ getMessage })`: when a recipient fails to decrypt a message sent by the bot and sends a retry receipt, Baileys calls `getMessage` to re-encrypt and resend the original payload.

---

## 5. How Sending Messages Works

Source files:
- `asamake/lib/Messages/Base.js`
- `asamake/lib/Messages/Media.js`
- `asamake/lib/Functions/buttons.js`
- `asamake/lib/Functions/adReply.js`

### 5.1 Text, Replies, Edits, Deletes, Reactions & Presence

Every standard send delegates to `sock.sendMessage(jid, content, opts)`:

| Action | Underlying Baileys Call | `MessageContext` Shortcut |
|---|---|---|
| Plain text | `sock.sendMessage(jid, { text })` | `message.sendText(text)` |
| Quoted reply | `sock.sendMessage(jid, { text }, { quoted: msg })` | `message.reply(text)` |
| Edit bot's message | `sock.sendMessage(jid, { text, edit: sent.key })` | `message.edit(text, key)` |
| Delete for everyone | `sock.sendMessage(jid, { delete: sent.key })` | `message.delete(key)` |
| React (`⏳`, `✅`, `❌`, clear `''`) | `sock.sendMessage(jid, { react: { text: emoji, key: msg.key } })` | `message.react(e)` / `.wait()` / `.done()` / `.fail()` |
| Typing indicator | `sock.sendPresenceUpdate('composing', jid)` → `'paused'` | `message.withTyping(fn)` |
| Mark read (blue ticks) | `sock.readMessages([msg.key])` | `message.markRead()` |
| Mentions | `sock.sendMessage(jid, { text: '@234...', mentions: [jid] })` | `message.sendMessage(jid, ...)` |
| Rich link preview card | `sock.sendMessage(jid, { text, contextInfo: { externalAdReply } })` | `buildAdReply(...)` |

> **UX tip:** `message.wait()` (reacts `⏳`), `message.done()` (clears reaction), and `message.edit(newText, sent.key)` give WhatsApp a super clean loading/updating experience without spamming extra messages!

### 5.2 Sending Media (Images, Videos, Audio, Stickers)

`lib/Messages/Media.js` accepts a **`Buffer`**, a **local file path**, or an **`https://` URL** (`resolveSource` converts URLs into `{ url }` and reads local paths into Buffers):

```js
// Image
await sock.sendMessage(jid, { image: bufferOrUrlObj, caption: '...', viewOnce: false }, { quoted })

// Video (or GIF with gifPlayback: true)
await sock.sendMessage(jid, { video: bufferOrUrlObj, caption: '...', gifPlayback: false }, { quoted })

// Audio / Voice Note (PTT)
await sock.sendMessage(jid, { audio: bufferOrUrlObj, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted })

// Document
await sock.sendMessage(jid, { document: bufferOrUrlObj, mimetype: 'application/pdf', fileName: 'report.pdf', caption: '...' })

// Sticker (.webp)
await sock.sendMessage(jid, { sticker: webpBuffer })
```

### 5.3 Interactive Native-Flow Buttons & Lists

`lib/Functions/buttons.js` implements WhatsApp's modern **native-flow interactive messages** (since legacy `buttonsMessage` was deprecated by WhatsApp):

- Builds a `proto.Message.InteractiveMessage` with optional `header`, `body`, `footer`, and `nativeFlowMessage.buttons`.
- Wraps it with `generateWAMessageFromContent(jid, { interactiveMessage }, { userJid, quoted })`.
- Sends it via **`sock.relayMessage`** (not `sendMessage`) with extra XML stanza nodes (`additionalNodes`):
  - A `<biz>` node containing `<interactive type="native_flow" v="1"><native_flow v="9" name="mixed"/></interactive>` and `privacy_mode_ts`.
  - In private chats (DMs), prepends `<bot biz_bot="1"/>`.
- Supported button types:
  - `reply` / `quick_reply` — clickable button returning `id` in `interactiveResponseMessage`
  - `list` / `single_select` — expandable bottom-sheet menu with sections & rows
  - `url` / `cta_url` — opens external link
  - `copy` / `cta_copy` — one-tap copy to clipboard
  - `call` / `cta_call` — dials phone number

> **CRITICAL CAVEAT:** Native-flow interactive buttons render on **WhatsApp Mobile (iOS/Android)**, but **WhatsApp Web & Desktop** often display them as plain text or *"This message isn't supported"*. Because WhatsApp can also change or tighten native-flow relay rules at any time, **Lazity should never depend exclusively on interactive buttons** — always support clean numbered/keyword replies (e.g. `1` Edit, `2` Regenerate, `3` Platforms, `4` Publish now, `5` Schedule, `0` Discard) as the universal path, with buttons as an optional enhancement.

---

## 6. Bugs, Security Issues & Gotchas Found in `rea-Wa-bot`

When bringing this connector into Lazity, **do not copy these bugs blindly** — fix every one of them:

| # | Severity | Issue in `rea-Wa-bot` | Fix for Lazity |
|---|---|---|---|
| 1 | **Critical** | **`asamake/lib/sessionLoader.js` ignores `res.data.files`!** Even though `asamake-scan/server.js` carefully packs all auth files (`pre-key-*`, `session-*`, `lid-mapping-*`) into v2 `files` to prevent permanent `"Bad MAC"` errors, `sessionLoader.js` only writes `res.data.creds` to `creds.json`. | Restore **every** file in `files` — or better yet, store Baileys auth state directly in Lazity's PostgreSQL database via a Prisma-backed Baileys `AuthenticationState` adapter (no MongoDB, no ephemeral `./auth/` disk wipes). |
| 2 | **Critical** | **Hardcoded `eval()` backdoor in `messageHandler.js`:** Lines 118–143 run `eval()` on any message starting with `>` from a hardcoded phone number (`Main_Dev`). | Strip completely. Never include `eval()` in Lazity. |
| 3 | **High** | **Unauthenticated & reusable session endpoint (`GET /api/session/:id`):** Anyone who guesses/obtains a session ID gets full decrypted WhatsApp credentials; sessions are never deleted after being claimed; `CheckSession.jsx` leaks full decrypted `creds` to the browser. | Protect pairing endpoints behind auth (or single-use claim token), never send `creds` to the browser, and consume/delete temporary pairing blobs once claimed (or pair directly inside Lazity so credentials never leave the backend). |
| 4 | **High** | **Ephemeral disk vs. live Signal state:** Baileys mutates Signal keys on every message. If `./auth/` is lost on container redeploy and you re-download the original pairing snapshot, the ratchet is stale and decryption breaks. | Persist live `creds` + Signal `keys` in PostgreSQL (or a persistent Docker volume). |
| 5 | **Medium** | **Reconnect re-initializes app singletons in `app.js`:** `setTimeout(startBot, delay)` re-runs `db.init()`, `loadPlugins()`, `startActivityTracker()`, and `startReminders()` on every disconnect, and doesn't remove listeners from the dead socket first. | Separate one-time app bootstrap from `connectSocket()`, and always call `oldSock.ev.removeAllListeners()` before creating a new socket. |
| 6 | **Medium** | **Hardcoded Render URL & TTL mismatch:** `sessionLoader.js` hardcodes `https://asamake.onrender.com`; `sessionStore.js` expires sessions after **7 days** (`604800s`) while UI/API text says **3 days**. | Drive all URLs and TTLs from `@lazity/config`. |
| 7 | **Medium** | **Only ONE socket per WhatsApp account:** Unlike Telegram's stateless Bot HTTP API (where `apps/bot` and `apps/worker` can both call `new Telegram(token)` independently), WhatsApp allows **only one** Baileys WebSocket connection per paired session. Opening a second socket kicks the first one off with `440` (`connectionReplaced`). | `apps/whatsapp` must own the single live Baileys socket; `apps/worker` sends WhatsApp status notifications through `apps/whatsapp` (via Redis pub/sub or an internal HTTP endpoint). |

---

## 7. Blueprint: Plugging This Into Lazity

Because Lazity's engine (`@lazity/core`) is already completely decoupled from Telegram, adding WhatsApp fits straight into the existing monorepo:

```mermaid
flowchart LR
  TG[Telegram] --> BOT[apps/bot]
  WA["WhatsApp (Mobile/Web)"] --> WAAPP["apps/whatsapp\n(Baileys + QR/Pair Web UI)"]
  WEB["apps/web (future)"] -.-> CORE
  DESK["apps/desktop (future)"] -.-> CORE

  BOT --> CORE[packages/core]
  WAAPP --> CORE
  CORE --> DB[(PostgreSQL)]
  CORE --> Q[(Redis / BullMQ)]
  Q --> WORKER[apps/worker]
  WORKER --> CORE
  WORKER -- "Telegram HTTP API" --> TG
  WORKER -- "Redis pub/sub -> single WA socket" --> WAAPP
```

### Concrete Changes Needed When We Build It

1. **`packages/db/prisma/schema.prisma`:**
   - Add `whatsappPhone String? @unique` and `whatsappLid String? @unique` to `User` (so a user can interact via Telegram, WhatsApp, or link both to the same Lazity account!).
   - Add a `WhatsappAuthKey` table (`sessionId`, `key`, `value` encrypted with `ENCRYPTION_KEY`) so Baileys' `auth.creds` and `auth.keys` persist directly in Postgres — **eliminating MongoDB and preventing Signal ratchet loss on container restarts**.
   - Alternatively, support importing an existing `ASM_...` session from `asamake-scan` as a fallback/migration path (properly restoring all v2 `files`).

2. **`packages/core`:**
   - Add `users.findOrCreateByWhatsApp({ phone, lid, name })` in `users.service.js`.
   - Zero changes required to `content`, `ai`, `style`, `media`, `publishing`, or `queue`!
   - Note: `content.createContent({ userId, idea, source: 'whatsapp', media: [{ type, mimeType, sizeBytes, data: buffer }] })` already accepts the exact `Buffer` returned by Baileys' `downloadMediaMessage`!

3. **`apps/whatsapp` (new workspace package `@lazity/whatsapp`):**
   - **Connector / Pairing UI:** Embed the Express + WebSocket `/ws` QR & Pairing-Code flow from `asamake-scan` (or serve a lightweight pairing page / terminal QR) writing straight into the Postgres-backed Baileys auth store.
   - **Socket manager:** Single persistent Baileys `7.0.0-rc.6` socket with `cachedGroupMetadata`, `msgRetryCounterCache`, `getMessage`, `lidResolver`, and clean exponential-backoff reconnects.
   - **Message adapter:** Reuse `unwrapMessageContent`, `getMessageText`, `MessageContext`, and `lidResolver` from `asamake` (with allowlist lock on `WHATSAPP_ALLOWED_NUMBERS` + safe self-chat/DM gating so the bot never triggers on random group chats or loops on its own replies).
   - **Draft review UX:** Send the generated captions preview with clear numbered actions (`1` Edit, `2` Regenerate, `3` Platforms, `4` Publish now, `5` Schedule, `0` Discard) — and optionally native-flow buttons for mobile users — backed by per-chat session state (matching `apps/bot`).
   - **Commands:** Mirror Telegram commands (`/setai` or `.setai`, `/ai`, `/style`, `/setstyle`, `/accounts`, `/addaccount`, `/status`, `/cancel`). For `/setai`, attempt `sock.sendMessage(jid, { delete: msg.key })` to clear the key message if possible, and warn the user to delete it on their device too (WhatsApp only lets a bot delete its own messages in DMs, not the sender's!).

4. **`apps/worker/src/notifier.js`:**
   - Publish job completion events (`published` / `failed`) to a Redis channel (`lazity:notify:whatsapp`).
   - `apps/whatsapp` subscribes to that channel and calls `sock.sendMessage(userJid, { text })` over its single active Baileys socket — keeping WhatsApp notifications reliable without ever triggering a `440 connectionReplaced` disconnect.

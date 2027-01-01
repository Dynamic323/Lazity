import http from 'node:http';
import { spawn } from 'node:child_process';

const role = (process.env.LAZITY_ROLE || 'all').toLowerCase();
const skipMigrations = process.env.SKIP_MIGRATIONS === 'true';

function runOnce(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', ...opts });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}`))));
  });
}

// 1. Apply pending Prisma migrations on startup (idempotent — safe on every Railway deploy)
if (!skipMigrations && (role === 'all' || role === 'worker' || role === 'migrate')) {
  console.log('[lazity] Running database migrations (prisma migrate deploy)...');
  await runOnce('node', ['node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema=packages/db/prisma/schema.prisma']);
  if (role === 'migrate') process.exit(0);
}

// 2. Decide which processes this container should run
const targets = [];
if (role === 'all') {
  targets.push({ name: 'worker', entry: 'apps/worker/src/index.js' });
  if (process.env.TELEGRAM_BOT_TOKEN) {
    targets.push({ name: 'bot', entry: 'apps/bot/src/index.js' });
  } else {
    console.log('[lazity] TELEGRAM_BOT_TOKEN not set — skipping Telegram bot');
  }
  if (process.env.ENABLE_WHATSAPP === 'true') {
    targets.push({ name: 'whatsapp', entry: 'apps/whatsapp/src/index.js' });
  }
} else if (role === 'bot') {
  targets.push({ name: 'bot', entry: 'apps/bot/src/index.js' });
} else if (role === 'worker') {
  targets.push({ name: 'worker', entry: 'apps/worker/src/index.js' });
} else if (role === 'whatsapp') {
  targets.push({ name: 'whatsapp', entry: 'apps/whatsapp/src/index.js' });
} else {
  console.error(`[lazity] Unknown LAZITY_ROLE="${role}". Use: all | bot | worker | whatsapp`);
  process.exit(1);
}

const hasWhatsAppHttp = targets.some((t) => t.name === 'whatsapp');

// 3. Healthcheck server for Railway (WhatsApp already serves /health on PORT when enabled)
let healthServer = null;
if (!hasWhatsAppHttp) {
  const port = Number(process.env.PORT || 3000);
  healthServer = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, role, services: targets.map((t) => t.name) }));
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });
  healthServer.listen(port, '0.0.0.0', () => {
    console.log(`[lazity] Health endpoint listening on 0.0.0.0:${port}/health`);
  });
}

// 4. Spawn child processes and manage lifecycle cleanly
const children = [];
let shuttingDown = false;

function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[lazity] ${signal} received — stopping ${children.length} service(s)...`);
  healthServer?.close();
  for (const { child } of children) {
    try {
      child.kill(signal === 'CRASH' ? 'SIGTERM' : signal);
    } catch {
      // ignore
    }
  }
  setTimeout(() => process.exit(exitCode), 5_000).unref();
}

for (const t of targets) {
  console.log(`[lazity] Starting ${t.name} (${t.entry})`);
  const child = spawn('node', [t.entry], { stdio: 'inherit', env: process.env });
  children.push({ name: t.name, child });

  child.on('exit', (code, signal) => {
    if (shuttingDown) {
      if (children.every((c) => c.child.exitCode !== null || c.child.signalCode !== null)) {
        process.exit(0);
      }
      return;
    }
    console.error(`[lazity] Service "${t.name}" exited unexpectedly (code=${code}, signal=${signal})`);
    shutdown('CRASH', code || 1);
  });
}

process.once('SIGTERM', () => shutdown('SIGTERM', 0));
process.once('SIGINT', () => shutdown('SIGINT', 0));

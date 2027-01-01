import http from 'node:http';
import express from 'express';
import { WebSocketServer } from 'ws';
import { config, logger } from '@lazity/config';

const PAIRING_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Lazity — WhatsApp Connector</title>
<style>
  :root { color-scheme: dark; --bg:#0b0f14; --card:#131a23; --border:#243040; --text:#e8eef6; --muted:#8fa1b7; --accent:#25d366; --danger:#ef4444; }
  * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--text); padding:20px; }
  .card { width:100%; max-width:440px; background:var(--card); border:1px solid var(--border); border-radius:16px; padding:24px; }
  h1 { margin:0 0 6px; font-size:20px; }
  .sub { margin:0 0 18px; color:var(--muted); font-size:13px; }
  .tabs { display:flex; gap:8px; margin-bottom:18px; }
  .tab { flex:1; padding:10px; border:1px solid var(--border); border-radius:10px; background:transparent; color:var(--text); cursor:pointer; font-weight:600; }
  .tab.active { border-color:var(--accent); color:var(--accent); }
  .box { border:1px solid var(--border); border-radius:12px; padding:20px; text-align:center; background:#0e141c; min-height:220px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px; }
  img.qr { width:240px; height:240px; border-radius:10px; background:#fff; padding:8px; }
  .code { font-size:28px; font-weight:700; letter-spacing:4px; color:var(--accent); font-family: ui-monospace, monospace; }
  input { width:100%; padding:11px 12px; border-radius:10px; border:1px solid var(--border); background:#0b0f14; color:var(--text); font-size:15px; }
  button.primary { width:100%; padding:11px; border:0; border-radius:10px; background:var(--accent); color:#052010; font-weight:700; cursor:pointer; font-size:14px; }
  button.danger { width:100%; padding:10px; border:1px solid var(--danger); border-radius:10px; background:transparent; color:var(--danger); font-weight:600; cursor:pointer; margin-top:12px; }
  .status { margin-top:14px; font-size:13px; color:var(--muted); text-align:center; }
  .badge { display:inline-block; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:600; background:#163022; color:var(--accent); }
</style>
</head>
<body>
  <div class="card">
    <h1>Lazity WhatsApp Connector</h1>
    <p class="sub" id="modeLine">Connecting...</p>
    <div id="connectedView" style="display:none">
      <div class="box">
        <span class="badge">Connected</span>
        <div id="userInfo" style="font-size:16px;font-weight:600"></div>
        <div class="sub" style="margin:0">Send a text idea, photo, or video to Lazity on WhatsApp.</div>
      </div>
      <button class="danger" id="resetBtn">Unlink &amp; Pair Another Number</button>
    </div>
    <div id="pairView">
      <div class="tabs">
        <button class="tab active" id="tabQr">QR Code</button>
        <button class="tab" id="tabPair">Pairing Code</button>
      </div>
      <div id="qrPanel" class="box">
        <div class="sub" style="margin:0">Link via WhatsApp → Settings → Linked Devices</div>
        <img id="qrImg" class="qr" style="display:none" alt="WhatsApp QR" />
        <button class="primary" id="startQrBtn">Generate QR Code</button>
      </div>
      <div id="codePanel" class="box" style="display:none">
        <input id="phoneInput" type="tel" placeholder="Phone e.g. 2348012345678 (no +)" />
        <div id="pairCodeOut" class="code" style="display:none"></div>
        <button class="primary" id="startPairBtn">Get Pairing Code</button>
      </div>
    </div>
    <div class="status" id="status"></div>
  </div>
<script>
  // Pass token via ?token=... when WHATSAPP_PAIR_SECRET is enabled
  const token = new URLSearchParams(location.search).get('token');
  const wsQuery = token ? '?token=' + encodeURIComponent(token) : '';
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws' + wsQuery);
  const $ = (id) => document.getElementById(id);

  $('tabQr').onclick = () => {
    $('tabQr').classList.add('active'); $('tabPair').classList.remove('active');
    $('qrPanel').style.display = 'flex'; $('codePanel').style.display = 'none';
  };
  $('tabPair').onclick = () => {
    $('tabPair').classList.add('active'); $('tabQr').classList.remove('active');
    $('codePanel').style.display = 'flex'; $('qrPanel').style.display = 'none';
  };
  $('startQrBtn').onclick = () => ws.send(JSON.stringify({ type: 'start-qr' }));
  $('startPairBtn').onclick = () => ws.send(JSON.stringify({ type: 'start-pair', phone: $('phoneInput').value }));
  $('resetBtn').onclick = () => { if (confirm('Unlink this WhatsApp session?')) ws.send(JSON.stringify({ type: 'reset' })); };

  ws.onmessage = (ev) => {
    const s = JSON.parse(ev.data);
    $('modeLine').textContent = 'Mode: ' + (s.mode === 'self' ? 'Self-chat (Message Yourself)' : 'Dedicated Bot Number');
    $('status').textContent = s.message || '';

    if (s.state === 'open') {
      $('connectedView').style.display = 'block';
      $('pairView').style.display = 'none';
      $('userInfo').textContent = (s.user?.name || 'Connected') + ' (+' + (s.user?.number || '') + ')';
      return;
    }
    $('connectedView').style.display = 'none';
    $('pairView').style.display = 'block';

    if (s.qrDataUrl) { $('qrImg').src = s.qrDataUrl; $('qrImg').style.display = 'block'; }
    else { $('qrImg').style.display = 'none'; }

    if (s.pairCode) {
      const c = s.pairCode;
      $('pairCodeOut').textContent = c.length === 8 ? c.slice(0,4) + ' - ' + c.slice(4) : c;
      $('pairCodeOut').style.display = 'block';
    } else { $('pairCodeOut').style.display = 'none'; }
  };
</script>
</body>
</html>`;

function isAuthorized(req) {
  const secret = config.WHATSAPP_PAIR_SECRET;
  if (!secret) return true;
  const url = new URL(req.url, 'http://localhost');
  if (url.searchParams.get('token') === secret) return true;
  const auth = req.headers.authorization || '';
  if (auth === `Bearer ${secret}`) return true;
  return false;
}

/**
 * Lightweight Express + WebSocket pairing UI (adapted from asamake-scan).
 * Runs inside `apps/whatsapp` so credentials stay in Postgres and never leave the backend.
 */
export function startPairingServer(waClient) {
  const app = express();

  app.get('/health', (_req, res) => {
    res.json({ ok: true, state: waClient.state, mode: config.WHATSAPP_MODE });
  });

  app.get('/', (req, res) => {
    if (!isAuthorized(req)) {
      return res.status(401).type('text').send('Unauthorized — append ?token=YOUR_WHATSAPP_PAIR_SECRET');
    }
    res.type('html').send(PAIRING_HTML);
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcast = (snapshot) => {
    const payload = JSON.stringify(snapshot);
    for (const ws of wss.clients) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  };
  waClient.on('state', broadcast);

  wss.on('connection', (ws, req) => {
    if (!isAuthorized(req)) {
      ws.close(1008, 'Unauthorized');
      return;
    }
    ws.send(JSON.stringify(waClient.getSnapshot()));

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === 'start-qr') {
        await waClient.startPairing('qr');
      } else if (msg.type === 'start-pair') {
        const phone = String(msg.phone || '').replace(/[^0-9]/g, '');
        if (phone.length < 10) {
          ws.send(JSON.stringify({ ...waClient.getSnapshot(), message: 'Enter a valid international phone number (digits only).' }));
          return;
        }
        await waClient.startPairing('pair', phone);
      } else if (msg.type === 'reset') {
        await waClient.resetSession();
      }
    });
  });

  const port = config.PORT ?? config.WHATSAPP_PORT;
  server.listen(port, '0.0.0.0', () => {
    logger.info({ port, protected: Boolean(config.WHATSAPP_PAIR_SECRET) }, '📱 WhatsApp pairing UI listening');
  });

  return {
    close: () => new Promise((resolve) => {
      waClient.off('state', broadcast);
      wss.close(() => server.close(() => resolve()));
    }),
  };
}

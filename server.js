// Remote browser: Chrome (headless=new) in $HOME + CDP screencast.
// Transport: WebSocket when the tunnel supports it (Dev Tunnels), automatic HTTP long-poll fallback otherwise.
// No root, no Docker, no Xvfb. Requires Node 18+ and the "ws" package.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const WebSocket = require('ws');

const PORT = +process.env.PORT || 8079;
const CDP_PORT = 9222;
const W = 1280, H = 800;
const TOKEN = process.env.TOKEN || crypto.randomBytes(16).toString('hex');
const HOME = process.env.HOME;
const PROFILE = process.env.PROFILE_DIR || path.join(HOME, 'rb-profile');
const PROXY = process.env.PROXY; // e.g. socks5://127.0.0.1:1055
// Make the browser's identity consistent with the IP it exits from. Override per run, e.g.
//   TZ_NAME=America/New_York LANG_TAG=en-US ./start.sh
const TZ_NAME = process.env.TZ_NAME || 'Asia/Jerusalem';
const LANG_TAG = process.env.LANG_TAG || 'he-IL';
const LANG_BASE = LANG_TAG.split('-')[0];

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = path.join(HOME, 'browser', 'chrome');
  for (const d of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    const p = path.join(base, d, 'chrome-linux64', 'chrome');
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Chrome not found. Run start.sh or set CHROME_PATH.');
}

// ---------- audio output (PulseAudio null sink + FFmpeg capture) ----------
const audioSink = 'rb_audio';
try {
  spawnSync('pulseaudio', ['--start', '--exit-idle-time=-1'], { stdio: 'ignore' });
  const sinks = spawnSync('pactl', ['list', 'short', 'sinks'], { encoding: 'utf8' });
  if (!sinks.stdout?.split('\n').some(line => line.split('\t')[1] === audioSink)) {
    spawnSync('pactl', ['load-module', 'module-null-sink', 'sink_name=rb_audio', 'sink_properties=device.description=RemoteBrowserAudio'], { stdio: 'ignore' });
  }
} catch (e) { console.error('[audio] PulseAudio setup:', e.message); }

// ---------- launch Chrome ----------
const chromeArgs = [
  '--headless=new',
  `--remote-debugging-port=${CDP_PORT}`,
  '--remote-debugging-address=127.0.0.1',
  `--user-data-dir=${PROFILE}`,
  `--window-size=${W},${H}`,
  '--no-sandbox', '--disable-dev-shm-usage',
  `--lang=${LANG_TAG}`,
  '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
];
// In GPU-less containers, opt in to Chromium's software WebGL implementation.
// This lowers graphics-process security guarantees; enable only when needed.
if (process.env.RB_ENABLE_SWIFTSHADER === '1') {
  chromeArgs.push('--enable-unsafe-swiftshader');
  console.log('[browser] SwiftShader software WebGL enabled by RB_ENABLE_SWIFTSHADER=1');
}
// Let Chrome select its normal graphics backend unless the opt-in above is set.
if (PROXY) chromeArgs.push(`--proxy-server=${PROXY}`);
chromeArgs.push('about:blank');

const chrome = spawn(findChrome(), chromeArgs, { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PULSE_SINK: audioSink } });
chrome.on('exit', (c) => { console.error('Chrome exited', c); process.exit(1); });
for (const s of ['SIGINT', 'SIGTERM', 'exit']) process.on(s, () => { try { chrome.kill(); } catch {} if (s !== 'exit') process.exit(0); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- CDP ----------
let cdp, msgId = 0, activeTargetId = null;
const pending = new Map();
const clients = new Set();

function cdpSend(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    cdp.send(JSON.stringify({ id, method, params }));
  });
}

async function connectCdp(targetId = null) {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && (!targetId || t.id === targetId));
    } catch {}
    if (!target) await sleep(500);
  }
  if (!target) throw new Error('Could not reach Chrome DevTools port');

  activeTargetId = target.id;
  cdp = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((r, j) => { cdp.on('open', r); cdp.on('error', j); });
  cdp.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (p) m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    } else {
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params?.exceptionDetails;
        console.error('[page:exception]', d?.text || 'JavaScript exception', d?.url || '', d?.lineNumber ?? '');
      } else if (m.method === 'Runtime.consoleAPICalled') {
        const a = m.params?.args || [];
        const msg = a.map(x => x.value ?? x.description ?? '').join(' ').slice(0, 1000);
        if (m.params?.type === 'error' || m.params?.type === 'warning') console.error('[page:console]', m.params.type, msg);
      } else if (m.method === 'Log.entryAdded') {
        const e = m.params?.entry;
        if (e?.level === 'error' || e?.level === 'warning') console.error('[browser:log]', e.level, String(e.text || '').slice(0, 1000), e.url || '');
      } else if (m.method === 'Network.loadingFailed') {
        const e = m.params;
        console.error('[network:failed]', e.errorText, e.blockedReason || '', e.canceled ? '(canceled)' : '');
      } else if (m.method === 'Network.responseReceived') {
        const r = m.params?.response;
        const u = r?.url || '';
        if (/challenges\.cloudflare\.com|turnstile/i.test(u)) {
          console.log('[cloudflare:response]', r.status, r.statusText || '', u.slice(0, 500));
        }
      }
      onEvent(m);
    }
  });

  await cdpSend('Page.enable');

  // Keep the remote page viewport exactly aligned with the 1280x800 canvas.
  // Without this, screenshots may have a different aspect ratio and click coordinates drift.
  await cdpSend('Emulation.setDeviceMetricsOverride', {
    width: W, height: H, deviceScaleFactor: 1, mobile: false,
  });

  // Preserve native page APIs; enable diagnostics for JavaScript, console and network.
  await cdpSend('Runtime.enable').catch(() => {});
  await cdpSend('Log.enable').catch(() => {});
  await cdpSend('Network.enable', { maxTotalBufferSize: 5_000_000, maxResourceBufferSize: 1_000_000 }).catch(() => {});
}

let latest = { seq: 0, url: '' };
const ring = new Map();            // seq -> Buffer (4-byte BE seq + jpeg)
const waiters = new Set();         // { k, res, timer }
let httpFrameSeq = 0;
function frameBuf(seq, jpeg) { const h = Buffer.alloc(4); h.writeUInt32BE(seq); return Buffer.concat([h, jpeg]); }
function sendFrame(res, buf) {
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(buf);
}
function onEvent(m) {
  if (m.method === 'Page.screencastFrame') {
    const { data, sessionId } = m.params;
    const seq = ++latest.seq;
    const jpeg = Buffer.from(data, 'base64');
    ring.set(seq, frameBuf(seq, jpeg));
    ring.delete(seq - 40);
    for (const w of [...waiters]) if (w.k <= seq) { clearTimeout(w.timer); waiters.delete(w); sendFrame(w.res, ring.get(w.k) || ring.get(seq)); }
    cdpSend('Page.screencastFrameAck', { sessionId }).catch(() => {});
  } else if (m.method === 'Page.frameNavigated' && !m.params.frame.parentId) {
    latest.url = m.params.frame.url;
    const msg = JSON.stringify({ url: latest.url });
  } else if (m.method === 'Page.javascriptDialogOpening') {
    cdpSend('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  }
}

async function startScreencast() { /* HTTP snapshot mode: no screencast stream. */ }

function normaliseUrl(s) {
  s = String(s || '').trim();
  if (!s) return 'about:blank';
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
  if (!/\s/.test(s) && s.includes('.')) return 'https://' + s;
  return 'https://www.google.com/search?q=' + encodeURIComponent(s);
}

async function handle(m) {
  switch (m.t) {
    case 'nav': return cdpSend('Page.navigate', { url: normaliseUrl(m.url) });
    case 'reload': return cdpSend('Page.reload');
    case 'back':
    case 'forward': {
      const h = await cdpSend('Page.getNavigationHistory');
      const e = h.entries[h.currentIndex + (m.t === 'back' ? -1 : 1)];
      if (e) return cdpSend('Page.navigateToHistoryEntry', { entryId: e.id });
      return;
    }
    case 'mouse':
      return cdpSend('Input.dispatchMouseEvent', {
        type: m.type, x: m.x, y: m.y, button: m.button, buttons: m.buttons | 0,
        clickCount: m.clickCount | 0, modifiers: m.mods | 0,
      });
    case 'wheel':
      return cdpSend('Input.dispatchMouseEvent', { type: 'mouseWheel', x: m.x, y: m.y, deltaX: m.dx, deltaY: m.dy });
    case 'key': {
      const p = {
        type: m.dir === 'up' ? 'keyUp' : (m.text ? 'keyDown' : 'rawKeyDown'),
        key: m.key, code: m.code, windowsVirtualKeyCode: m.vk | 0, nativeVirtualKeyCode: m.vk | 0, modifiers: m.mods | 0,
      };
      if (m.text && m.dir === 'down') { p.text = m.text; p.unmodifiedText = m.text; }
      if (m.cmd) p.commands = [m.cmd];
      return cdpSend('Input.dispatchKeyEvent', p);
    }
    case 'text': return cdpSend('Input.insertText', { text: String(m.text || '') });
  }
}

// ---------- HTTP + WebSocket (HTTP endpoints stay as a fallback for relays that block upgrades) ----------
const REQUIRE_TOKEN = process.env.REQUIRE_TOKEN === '1';
const authed = (req) => !REQUIRE_TOKEN || new URL(req.url, 'http://x').searchParams.get('token') === TOKEN;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  if (!authed(req)) { res.writeHead(403); return res.end('Forbidden'); }

  if (req.method === 'GET' && p.endsWith('/tabs')) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(tabs.filter(t => t.type === 'page').map(t => ({id:t.id,title:t.title,url:t.url,active:t.id===activeTargetId}))));
    } catch { res.writeHead(503); return res.end('[]'); }
  }
  if (req.method === 'POST' && p.endsWith('/tab/new')) {
    try {
      const t = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, {method:'PUT'})).json();
      if (cdp) cdp.close();
      for (const [id, item] of pending) { item.reject(new Error('Tab changed')); pending.delete(id); }
      await connectCdp(t.id);
      res.writeHead(200, {'Content-Type':'application/json'}); return res.end(JSON.stringify({id:t.id}));
    } catch(e) { res.writeHead(500); return res.end(e.message); }
  }
  if (req.method === 'POST' && p.endsWith('/tab/switch')) {
    try {
      let body=''; for await (const d of req) body+=d;
      const {id} = JSON.parse(body);
      if (cdp) cdp.close();
      for (const [n, item] of pending) { item.reject(new Error('Tab changed')); pending.delete(n); }
      await connectCdp(id);
      res.writeHead(204); return res.end();
    } catch(e) { res.writeHead(500); return res.end(e.message); }
  }
  if (req.method === 'POST' && p.endsWith('/tab/close')) {
    try {
      let body=''; for await (const d of req) body+=d;
      const {id} = JSON.parse(body);
      await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${encodeURIComponent(id)}`);
      const tabs = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const next = tabs.find(t => t.type==='page' && t.id!==id);
      if (next) {
        if (cdp) cdp.close();
        for (const [n, item] of pending) { item.reject(new Error('Tab changed')); pending.delete(n); }
        await connectCdp(next.id);
      }
      res.writeHead(204); return res.end();
    } catch(e) { res.writeHead(500); return res.end(e.message); }
  }
  if (req.method === 'GET' && p.endsWith('/audio')) {
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store, no-cache', 'Connection': 'keep-alive' });
    const ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'pulse', '-i', 'rb_audio.monitor', '-vn', '-ac', '2', '-ar', '44100', '-codec:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'] });
    ffmpeg.stdout.pipe(res);
    const stopAudio = () => { ffmpeg.stdout.unpipe(res); ffmpeg.kill('SIGTERM'); };
    res.on('close', stopAudio);
    ffmpeg.on('error', e => { console.error('[audio] FFmpeg:', e.message); if (!res.headersSent) res.writeHead(503); res.end(); });
    return;
  }

  // Clipboard bridge: copy the remote page's current selection to the
  // viewer, and paste viewer text into the remote page.
  if (req.method === 'GET' && p.endsWith('/clipboard')) {
    try {
      const r = await cdpSend('Runtime.evaluate', {
        expression: `(() => {
          const el = document.activeElement;
          if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') &&
              el.selectionStart != null && el.selectionEnd > el.selectionStart) {
            return el.value.slice(el.selectionStart, el.selectionEnd);
          }
          const sel = window.getSelection();
          return sel ? sel.toString() : '';
        })()`,
        returnByValue: true,
      });
      const text = r?.result?.value || '';
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ text }));
    } catch (e) { res.writeHead(503); return res.end(JSON.stringify({ text: '', error: e.message })); }
  }
  if (req.method === 'POST' && p.endsWith('/clipboard')) {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      try {
        const { text } = JSON.parse(body || '{}');
        if (typeof text === 'string' && text) {
          await cdpSend('Input.insertText', { text });
        }
        res.writeHead(204); res.end();
      } catch (e) { res.writeHead(500); res.end(e.message); }
    });
    return;
  }

  if (req.method === 'GET' && p.endsWith('/url')) {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    return res.end(latest.url);
  }
  if (req.method === 'GET' && p.endsWith('/frame')) {
    const k = +u.searchParams.get('n') || 0;   // 0 = "give me the newest frame"
    try {
      const shot = await cdpSend('Page.captureScreenshot', { format: 'jpeg', quality: 55, fromSurface: true });
      const jpeg = Buffer.from(shot.data, 'base64');
      const h = Buffer.alloc(4); h.writeUInt32BE(++httpFrameSeq);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
      return res.end(Buffer.concat([h, jpeg]));
    } catch (e) { res.writeHead(503); return res.end('Screenshot unavailable'); }
  }

  if (req.method === 'POST' && p.endsWith('/in')) {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      try { const x = JSON.parse(body); for (const m of Array.isArray(x) ? x : [x]) await handle(m).catch(() => {}); } catch {}
      res.writeHead(204); res.end();
    });
    return;
  }

  if (req.method === 'GET' && (p.endsWith('/') || p.endsWith('/index.html'))) {
    console.log('[http] page', p);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    let html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    if (REQUIRE_TOKEN) html = html.replace('<head>', `<head><script>window.__RB_TOKEN__=${JSON.stringify(TOKEN)}</script>`);
    return res.end(html);
  }
  res.writeHead(404); res.end('Not found');
});

// Browser clients use HTTP only. WebSocket is retained solely for Chrome's internal CDP connection.

connectCdp().then(async () => {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Listening on 127.0.0.1:${PORT}`);
    console.log('HTTP-only mode: snapshots are requested over HTTP; no browser video/WebSocket stream.');
    if (!REQUIRE_TOKEN) console.log('WARNING: authentication is OFF. Stop the server when done.');
  });
}).catch((e) => { console.error(e); process.exit(1); });

// Password-protected host for the EGM R&D financing chain map and the pipeline decision map.
// No dependencies. GET anything without a session -> login page. POST /login with the right
// password (SITE_PASSWORD env var) -> signed session cookie for 30 days -> the pages below.
// /healthz is open.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.SITE_PASSWORD || '';
const COOKIE = 'egm_map_session';
const MAX_AGE = 60 * 60 * 24 * 30;
const SECURE = process.env.NODE_ENV !== 'development';
// Both pages are read once at boot, as the map always was. Anything not named here falls back
// to the financing chain, so existing links and bookmarks keep working.
const pages = {
  '/': fs.readFileSync(path.join(__dirname, 'index.html')),
  '/decisions': fs.readFileSync(path.join(__dirname, 'decisions.html')),
};
const loginTemplate = fs.readFileSync(path.join(__dirname, 'login.html'), 'utf8');

// Session token is derived from the password, so changing the password logs everyone out.
const secret = crypto.createHash('sha256').update('egm-rd-map-v1:' + PASSWORD).digest();
const token = crypto.createHmac('sha256', secret).update('session-ok').digest('hex');

function safeEqual(a, b) {
  const x = Buffer.from(String(a), 'utf8');
  const y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function hasSession(req) {
  const c = parseCookies(req)[COOKIE];
  return Boolean(PASSWORD && c && safeEqual(c, token));
}
function cookieHeader(value, maxAge) {
  return COOKIE + '=' + value + '; Path=/; Max-Age=' + maxAge + '; HttpOnly; SameSite=Lax' + (SECURE ? '; Secure' : '');
}

// Brute-force damper: ten wrong attempts per IP per 15 minutes.
const attempts = new Map();
function attemptsFor(ip) {
  const now = Date.now();
  const rec = attempts.get(ip) || { n: 0, t: now };
  if (now - rec.t > 15 * 60 * 1000) { rec.n = 0; rec.t = now; }
  attempts.set(ip, rec);
  return rec;
}

function renderLogin(res, status, error) {
  const html = loginTemplate.replace('{{error}}', error ? '<p class="error" role="alert">' + error + '</p>' : '');
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; if (data.length > limit) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (!PASSWORD) { res.writeHead(503, { 'Content-Type': 'text/plain' }); return res.end('Site password is not configured.'); }

  if (req.method === 'POST' && url.pathname === '/login') {
    const rec = attemptsFor(ip);
    if (rec.n >= 10) return renderLogin(res, 429, 'Too many attempts. Try again in 15 minutes.');
    let body = '';
    try { body = await readBody(req, 4096); } catch (e) { return renderLogin(res, 400, 'Could not read the form. Try again.'); }
    const pass = new URLSearchParams(body).get('password') || '';
    if (safeEqual(pass, PASSWORD)) {
      res.writeHead(303, { 'Set-Cookie': cookieHeader(token, MAX_AGE), Location: '/', 'Cache-Control': 'no-store' });
      return res.end();
    }
    rec.n += 1;
    return renderLogin(res, 401, 'That password didn’t match. Check it and try again.');
  }

  if (url.pathname === '/logout') {
    res.writeHead(303, { 'Set-Cookie': cookieHeader('', 0), Location: '/', 'Cache-Control': 'no-store' });
    return res.end();
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  if (!hasSession(req)) return renderLogin(res, 200, '');
  const key = url.pathname.replace(/\.html$/, '').replace(/(.)\/+$/, '$1');
  const body = pages[key] || pages['/'];
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' });
  res.end(req.method === 'HEAD' ? undefined : body);
}).listen(PORT, '0.0.0.0', () => console.log('egm-rd-map listening on ' + PORT));

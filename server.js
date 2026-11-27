// Road to 770: practice app server.
// Serves the app from ./public and stores progress and visits in PostgreSQL.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error('DATABASE_URL is not set'); process.exit(1); }
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

// Two accounts. Usernames and passwords come from the environment, never from the page.
const USERS = {
  [(process.env.STUDENT_USERNAME || 'samy').toLowerCase()]: { pw: process.env.STUDENT_PASSWORD, role: 'student', name: process.env.STUDENT_NAME || 'Samy' },
  [(process.env.ADMIN_USERNAME || 'subha').toLowerCase()]: { pw: process.env.ADMIN_PASSWORD, role: 'admin', name: process.env.ADMIN_NAME || 'Subha' },
};
for (const [u, v] of Object.entries(USERS)) if (!v.pw) { console.error(`Password for "${u}" is not set`); process.exit(1); }
const STUDENT = Object.keys(USERS).find(u => USERS[u].role === 'student');

const local = /localhost|127\.0\.0\.1/.test(DB_URL);
const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false } });

async function init() {
  await pool.query(`create table if not exists app_state (
    username text primary key, data jsonb not null, updated_at timestamptz not null default now())`);
  await pool.query(`create table if not exists visits (
    id text primary key, username text not null, data jsonb not null, updated_at timestamptz not null default now())`);
  await pool.query(`create index if not exists visits_user_idx on visits (username, updated_at desc)`);
}

// ---- signed session cookie ----
const b64 = s => Buffer.from(s).toString('base64url');
const sign = p => crypto.createHmac('sha256', SECRET).update(p).digest('base64url');
function makeToken(user) { const p = b64(JSON.stringify({ u: user, exp: Date.now() + 30 * 864e5 })); return p + '.' + sign(p); }
function readToken(t) {
  if (!t || !t.includes('.')) return null;
  const [p, s] = t.split('.');
  const good = sign(p);
  if (s.length !== good.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null;
  try { const v = JSON.parse(Buffer.from(p, 'base64url').toString()); return v.exp > Date.now() && USERS[v.u] ? v.u : null; } catch { return null; }
}
const cookieOf = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(x => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
function setCookie(res, val, maxAge) {
  res.setHeader('Set-Cookie', `r770=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
}
const same = (a, b) => { const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y); };

// ---- simple sign-in throttle: 10 tries per 15 minutes per address ----
const tries = new Map();
function throttled(ip) {
  const now = Date.now(), t = (tries.get(ip) || []).filter(x => now - x < 15 * 60e3);
  tries.set(ip, t);
  return t.length >= 10;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin'); next(); });

const auth = (req, res, next) => { const u = readToken(cookieOf(req).r770); if (!u) return res.status(401).json({ error: 'not signed in' }); req.user = u; next(); };
const admin = (req, res, next) => USERS[req.user].role === 'admin' ? next() : res.status(403).json({ error: 'admins only' });
const me = u => ({ user: u, role: USERS[u].role, name: USERS[u].name });

app.post('/api/login', (req, res) => {
  const ip = req.ip;
  if (throttled(ip)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });
  const u = String(req.body.username || '').trim().toLowerCase(), p = String(req.body.password || '').trim().toLowerCase();
  if (!USERS[u] || !same(p, USERS[u].pw.trim().toLowerCase())) { tries.get(ip).push(Date.now()); return res.status(401).json({ error: 'That username or password is not right.' }); }
  setCookie(res, makeToken(u), 30 * 86400);
  res.json(me(u));
});
app.post('/api/logout', (req, res) => { setCookie(res, '', 0); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => res.json(me(req.user)));

app.get('/api/state', auth, async (req, res, next) => {
  try { const r = await pool.query('select data from app_state where username = $1', [req.user]); res.json({ data: r.rows[0] ? r.rows[0].data : null }); } catch (e) { next(e); }
});
app.put('/api/state', auth, async (req, res, next) => {
  const d = req.body && req.body.data;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return res.status(400).json({ error: 'bad data' });
  try {
    const cur = await pool.query('select data from app_state where username = $1', [req.user]);
    const curReset = cur.rows[0] && cur.rows[0].data ? (cur.rows[0].data.resetAt || 0) : 0;
    if (curReset > (d.resetAt || 0)) return res.status(409).json({ error: 'progress was reset', reset: true });
    await pool.query(`insert into app_state (username, data, updated_at) values ($1, $2, now())
      on conflict (username) do update set data = excluded.data, updated_at = now()`, [req.user, d]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/visits', auth, async (req, res, next) => {
  const v = req.body && req.body.visit;
  if (!v || typeof v.id !== 'string' || v.id.length > 40) return res.status(400).json({ error: 'bad visit' });
  const clean = { id: v.id, start: +v.start || Date.now(), end: +v.end || Date.now(), active: Math.max(0, +v.active || 0), answered: Math.max(0, +v.answered || 0),
    fresh: !!v.fresh, device: String(v.device || '').slice(0, 60), did: String(v.did || '').slice(0, 20), screen: String(v.screen || '').slice(0, 20),
    who: USERS[req.user].role === 'admin' ? `${USERS[req.user].name} (admin)` : USERS[req.user].name, ip: req.ip };
  try {
    await pool.query(`insert into visits (id, username, data, updated_at) values ($1, $2, $3, now())
      on conflict (id) do update set data = excluded.data, updated_at = now() where visits.username = excluded.username`, [clean.id, req.user, clean]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Admin: the student's progress and everyone's visits.
app.get('/api/admin/overview', auth, admin, async (req, res, next) => {
  try {
    const s = await pool.query('select data, updated_at from app_state where username = $1', [STUDENT]);
    const v = await pool.query('select data from visits order by (data->>\'start\')::bigint desc limit 500');
    res.json({ student: { name: USERS[STUDENT].name, data: s.rows[0] ? s.rows[0].data : null, updated: s.rows[0] ? s.rows[0].updated_at : null }, visits: v.rows.map(r => r.data) });
  } catch (e) { next(e); }
});
app.post('/api/admin/reset', auth, admin, async (req, res, next) => {
  const who = req.body.who === 'self' ? req.user : STUDENT;
  // Keep a reset marker so a device holding an older copy discards it instead of restoring it.
  const fresh = { seen: [], sessions: [], active: null, hist: [], resetAt: Date.now() };
  try {
    await pool.query(`insert into app_state (username, data, updated_at) values ($1, $2, now())
      on conflict (username) do update set data = excluded.data, updated_at = now()`, [who, fresh]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.post('/api/admin/mark-done', auth, admin, async (req, res, next) => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).filter(x => /^[0-9a-f]{8}$/.test(x)).slice(0, 300);
  try {
    const r = await pool.query('select data from app_state where username = $1', [STUDENT]);
    const d = r.rows[0] ? r.rows[0].data : { seen: [], sessions: [], hist: [], active: null };
    d.seen = [...new Set([...(d.seen || []), ...ids])];
    await pool.query(`insert into app_state (username, data, updated_at) values ($1, $2, now())
      on conflict (username) do update set data = excluded.data, updated_at = now()`, [STUDENT, d]);
    res.json({ ok: true, added: ids.length });
  } catch (e) { next(e); }
});

app.get('/healthz', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '5m', index: 'index.html' }));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'server error' }); });

init().then(() => app.listen(PORT, () => console.log(`Road to 770 listening on ${PORT}`)))
  .catch(e => { console.error('Database setup failed:', e.message); process.exit(1); });

import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';

type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  ADMIN_PASSWORD: string; // secret：超级管理员密码
  SECRET: string; // secret：用于 key 哈希与管理员会话签名，至少 32 位随机字符串
  CHANGE_MODE?: string; // 'consume_all'（默认，整张 key 用掉、差额不退） | 'balance'（储值卡，扣价留余额）
  PREVIEW_COUNT?: string; // 免费试做题数，默认 2
};
type C = Context<{ Bindings: Env }>;

const app = new Hono<{ Bindings: Env }>();

/* ---------------- 工具函数 ---------------- */

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function sha256(data: string) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(data)));
}
/** 常量时间比较，避免时序攻击 */
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// 去掉 0/O/1/I/L 等易混字符，31 个字符 × 16 位 ≈ 79 bit 熵，爆破不可行
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function generateCode() {
  const out: string[] = [];
  const buf = new Uint8Array(32);
  while (out.length < 16) {
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < 248 && out.length < 16) out.push(ALPHABET[b % 31]); // 拒绝采样，避免取模偏差
    }
  }
  return out.join('').replace(/(.{4})(?=.)/g, '$1-');
}
const normalizeCode = (raw: string) => String(raw || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const codeHash = (env: Env, raw: string) => hmac(env.SECRET, 'key:' + normalizeCode(raw));

const clientIp = (c: C) => c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
const changeMode = (env: Env) => (env.CHANGE_MODE === 'balance' ? 'balance' : 'consume_all');
const previewCount = (env: Env) => Math.max(0, parseInt(env.PREVIEW_COUNT || '2', 10) || 0);

/** 固定窗口限流：bucket 在 windowSec 内最多 limit 次。返回 true 表示允许。 */
async function rateLimit(env: Env, bucket: string, limit: number, windowSec: number) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?1, 1, ?2)
     ON CONFLICT(bucket) DO UPDATE SET
       count    = CASE WHEN rate_limits.reset_at <= ?3 THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= ?3 THEN ?2 ELSE rate_limits.reset_at END
     RETURNING count`,
  )
    .bind(bucket, now + windowSec, now)
    .first<{ count: number }>();
  return (row?.count ?? 0) <= limit;
}

/** 访客令牌：前端在 localStorage 里随机生成，作为"这台设备"的身份，库里只存哈希 */
async function visitorHash(c: C) {
  const v = c.req.header('x-visitor') || '';
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(v)) return null;
  return sha256('visitor:' + v);
}

/* ---------------- 管理员会话 ---------------- */

const ADMIN_COOKIE = 'adm';
const SESSION_TTL = 12 * 3600;

async function isAdmin(c: C) {
  const v = getCookie(c, ADMIN_COOKIE);
  if (!v || !c.env.SECRET) return false;
  const [exp, sig] = v.split('.');
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return safeEqual(sig, await hmac(c.env.SECRET, 'admin-session:' + exp));
}

/* ---------------- 数据访问 ---------------- */

type TestRow = {
  id: string; title: string; description: string; theme: string; price: number;
  cover: string; content: string; published: number; sort: number;
};
type Content = { questions: { q: string; options: { text: string; score: number }[] }[]; results: { min: number; title: string; desc: string }[] };

const getTest = (env: Env, id: string) =>
  env.DB.prepare('SELECT * FROM tests WHERE id = ? AND published = 1').bind(id).first<TestRow>();

async function hasUnlock(env: Env, vh: string | null, testId: string) {
  if (!vh) return false;
  const r = await env.DB.prepare('SELECT 1 FROM unlocks WHERE visitor_hash = ? AND test_id = ?').bind(vh, testId).first();
  return !!r;
}

/* ---------------- 公开 API ---------------- */

app.get('/api/tests', async (c) => {
  const vh = await visitorHash(c);
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.title, t.description, t.theme, t.price, t.cover,
            json_array_length(t.content, '$.questions') AS question_count,
            EXISTS(SELECT 1 FROM unlocks u WHERE u.test_id = t.id AND u.visitor_hash = ?1) AS unlocked
     FROM tests t WHERE t.published = 1 ORDER BY t.sort, t.created_at`,
  )
    .bind(vh ?? '')
    .all();
  return c.json({ tests: results });
});

/** 测试详情：免费 / 已解锁 / 管理员 → 全部题目；否则只给前 N 题，结果解读不下发 */
app.get('/api/tests/:id', async (c) => {
  const t = await getTest(c.env, c.req.param('id'));
  if (!t) return c.json({ error: 'not_found' }, 404);
  const content = JSON.parse(t.content) as Content;
  const admin = await isAdmin(c);
  const unlocked = t.price === 0 || admin || (await hasUnlock(c.env, await visitorHash(c), t.id));
  const n = previewCount(c.env);
  return c.json({
    id: t.id, title: t.title, description: t.description, theme: t.theme, price: t.price, cover: t.cover,
    unlocked, adminBypass: admin && t.price > 0,
    totalQuestions: content.questions.length,
    previewCount: n,
    questions: unlocked ? content.questions : content.questions.slice(0, n),
    results: unlocked ? content.results : null,
    changeMode: changeMode(c.env),
  });
});

type Outcome = 'exact' | 'higher' | 'lower';
type KeyRow = { id: number; face_value: number; balance: number; status: string };

async function loadKeyForRedeem(c: C, body: { code?: string; testId?: string }) {
  const ip = clientIp(c);
  // 每个 IP 每 10 分钟最多 20 次校验尝试（含成功），防爆破
  if (!(await rateLimit(c.env, 'redeem:' + ip, 20, 600))) return { err: c.json({ error: 'rate_limited', message: '尝试太频繁，请 10 分钟后再试' }, 429) };
  const code = normalizeCode(body.code || '');
  if (code.length !== 16) return { err: c.json({ error: 'invalid', message: '兑换码格式不正确' }, 400) };
  const t = await getTest(c.env, String(body.testId || ''));
  if (!t) return { err: c.json({ error: 'not_found', message: '测试不存在' }, 404) };
  const k = await c.env.DB.prepare('SELECT id, face_value, balance, status FROM redeem_keys WHERE code_hash = ?')
    .bind(await codeHash(c.env, code))
    .first<KeyRow>();
  if (!k) return { err: c.json({ error: 'invalid', message: '兑换码无效' }, 400) };
  if (k.status === 'void') return { err: c.json({ error: 'void', message: '该兑换码已作废' }, 400) };
  if (k.status === 'used' || k.balance <= 0) return { err: c.json({ error: 'used', message: '该兑换码已被使用' }, 400) };
  const outcome: Outcome = k.balance === t.price ? 'exact' : k.balance > t.price ? 'higher' : 'lower';
  return { t, k, outcome };
}

/** 第一步：只校验、不消耗。前端根据 outcome 走三种分支 */
app.post('/api/redeem/check', async (c) => {
  const body = await c.req.json<any>().catch(() => ({}));
  const r = await loadKeyForRedeem(c, body);
  if ('err' in r) return r.err;
  const { t, k, outcome } = r;
  const mode = changeMode(c.env);
  const remainingAfter = outcome === 'lower' ? k.balance : mode === 'balance' ? k.balance - t.price : 0;
  return c.json({ ok: true, outcome, keyValue: k.balance, faceValue: k.face_value, testPrice: t.price, changeMode: mode, remainingAfter });
});

/** 第二步：确认兑换，原子扣减，写解锁记录 */
app.post('/api/redeem/confirm', async (c) => {
  const vh = await visitorHash(c);
  if (!vh) return c.json({ error: 'no_visitor', message: '缺少访客标识，请刷新页面' }, 400);
  const body = await c.req.json<any>().catch(() => ({}));
  const r = await loadKeyForRedeem(c, body);
  if ('err' in r) return r.err;
  const { t, k, outcome } = r;
  if (outcome === 'lower') return c.json({ error: 'insufficient', message: '兑换码余额不足以解锁该测试' }, 402);
  if (await hasUnlock(c.env, vh, t.id)) return c.json({ ok: true, alreadyUnlocked: true, remaining: k.balance });

  const mode = changeMode(c.env);
  const deduct = mode === 'balance' ? t.price : k.balance;
  // 条件更新保证并发安全：只有余额未被别人动过时才扣减成功（防重放 / 一码多用）
  const upd = await c.env.DB.prepare(
    `UPDATE redeem_keys
       SET balance = balance - ?1,
           status  = CASE WHEN balance - ?1 <= 0 THEN 'used' ELSE status END,
           used_at = unixepoch()
     WHERE id = ?2 AND status = 'active' AND balance = ?3`,
  )
    .bind(deduct, k.id, k.balance)
    .run();
  if (!upd.meta.changes) return c.json({ error: 'conflict', message: '兑换码状态已变化，请重试' }, 409);

  await c.env.DB.prepare('INSERT INTO unlocks (visitor_hash, test_id, key_id, amount, test_price, ip) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(vh, t.id, k.id, deduct, t.price, clientIp(c))
    .run();
  return c.json({ ok: true, outcome, deducted: deduct, remaining: k.balance - deduct });
});

/* ---------------- 管理后台 API ---------------- */

app.post('/api/admin/login', async (c) => {
  if (!(await rateLimit(c.env, 'login:' + clientIp(c), 5, 900))) return c.json({ error: 'rate_limited', message: '登录尝试过多，15 分钟后再试' }, 429);
  if (!c.env.ADMIN_PASSWORD || !c.env.SECRET) return c.json({ error: 'not_configured', message: '服务器未配置 ADMIN_PASSWORD / SECRET' }, 500);
  const { password } = await c.req.json<any>().catch(() => ({ password: "" }));
  const ok = safeEqual(await sha256(String(password || '')), await sha256(c.env.ADMIN_PASSWORD));
  if (!ok) return c.json({ error: 'bad_password', message: '密码错误' }, 401);
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL;
  setCookie(c, ADMIN_COOKIE, `${exp}.${await hmac(c.env.SECRET, 'admin-session:' + exp)}`, {
    httpOnly: true, secure: true, sameSite: 'Strict', path: '/', maxAge: SESSION_TTL,
  });
  return c.json({ ok: true });
});

app.post('/api/admin/logout', (c) => {
  deleteCookie(c, ADMIN_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

app.get('/api/admin/me', async (c) => c.json({ admin: await isAdmin(c) }));

// 以下接口都需要管理员登录
app.use('/api/admin/*', async (c, next) => {
  const p = c.req.path;
  if (p === '/api/admin/login' || p === '/api/admin/logout' || p === '/api/admin/me') return next();
  if (!(await isAdmin(c))) return c.json({ error: 'unauthorized' }, 401);
  return next();
});

app.get('/api/admin/keys', async (c) => {
  const status = c.req.query('status');
  const sql = `SELECT k.id, k.code_hint, k.face_value, k.balance, k.status, k.batch, k.note, k.created_at, k.used_at,
                      (SELECT COUNT(*) FROM unlocks u WHERE u.key_id = k.id) AS use_count
               FROM redeem_keys k ${status ? 'WHERE k.status = ?' : ''} ORDER BY k.id DESC LIMIT 500`;
  const stmt = c.env.DB.prepare(sql);
  const { results } = await (status ? stmt.bind(status) : stmt).all();
  return c.json({ keys: results });
});

/** 批量生成 key，明文只在这次响应里返回一次 */
app.post('/api/admin/keys', async (c) => {
  const { faceValue, count, note } = await c.req.json<any>().catch(() => ({}));
  const fv = Math.round(Number(faceValue));
  const n = Math.round(Number(count));
  if (!(fv > 0 && fv <= 1_000_000)) return c.json({ error: 'bad_face_value', message: '面值需为正数（单位：分）' }, 400);
  if (!(n >= 1 && n <= 200)) return c.json({ error: 'bad_count', message: '一次生成 1~200 个' }, 400);
  const batch = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const codes: string[] = [];
  const stmts = [];
  for (let i = 0; i < n; i++) {
    const code = generateCode();
    codes.push(code);
    stmts.push(
      c.env.DB.prepare('INSERT INTO redeem_keys (code_hash, code_hint, face_value, balance, batch, note) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(await codeHash(c.env, code), code.slice(-4), fv, fv, batch, String(note || '').slice(0, 100)),
    );
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, batch, faceValue: fv, codes });
});

app.post('/api/admin/keys/:id/void', async (c) => {
  const r = await c.env.DB.prepare("UPDATE redeem_keys SET status = 'void' WHERE id = ? AND status = 'active'").bind(c.req.param('id')).run();
  return c.json({ ok: !!r.meta.changes });
});

app.get('/api/admin/unlocks', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.test_id, t.title AS test_title, u.amount, u.test_price, u.ip, u.created_at,
            k.code_hint, k.face_value, substr(u.visitor_hash, 1, 8) AS visitor
     FROM unlocks u LEFT JOIN tests t ON t.id = u.test_id LEFT JOIN redeem_keys k ON k.id = u.key_id
     ORDER BY u.id DESC LIMIT 500`,
  ).all();
  return c.json({ unlocks: results });
});

app.get('/api/admin/tests', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, title, theme, price, published, sort, json_array_length(content, '$.questions') AS question_count,
            (SELECT COUNT(*) FROM unlocks u WHERE u.test_id = tests.id) AS unlock_count
     FROM tests ORDER BY sort, created_at`,
  ).all();
  return c.json({ tests: results });
});

app.patch('/api/admin/tests/:id', async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (b.price !== undefined) { sets.push('price = ?'); vals.push(Math.max(0, Math.round(Number(b.price)) || 0)); }
  if (b.published !== undefined) { sets.push('published = ?'); vals.push(b.published ? 1 : 0); }
  if (b.title !== undefined) { sets.push('title = ?'); vals.push(String(b.title)); }
  if (b.theme !== undefined) { sets.push('theme = ?'); vals.push(String(b.theme)); }
  if (!sets.length) return c.json({ error: 'nothing_to_update' }, 400);
  await c.env.DB.prepare(`UPDATE tests SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, c.req.param('id')).run();
  return c.json({ ok: true });
});

app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404));

// 其余请求交给静态资源（SPA）
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;

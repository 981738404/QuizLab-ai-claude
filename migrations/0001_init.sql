-- 测试（题目集）
CREATE TABLE tests (
  id          TEXT PRIMARY KEY,              -- slug，用于链接 /t/<id>
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  theme       TEXT NOT NULL,                 -- 主题，如 性格 / 情感 / 职场
  price       INTEGER NOT NULL DEFAULT 0,    -- 价格，单位：分；0 = 免费
  cover       TEXT NOT NULL DEFAULT '🧩',
  content     TEXT NOT NULL,                 -- JSON: { questions: [...], results: [...] }
  published   INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- 兑换码。只存哈希，不存明文（明文只在生成时展示一次）
CREATE TABLE redeem_keys (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash   TEXT NOT NULL UNIQUE,          -- HMAC-SHA256(SECRET, 规范化后的 key)
  code_hint   TEXT NOT NULL,                 -- 末 4 位，方便后台辨认
  face_value  INTEGER NOT NULL,              -- 面值（分）
  balance     INTEGER NOT NULL,              -- 剩余额度（分），consume_all 模式下用一次即归零
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','used','void')),
  batch       TEXT NOT NULL DEFAULT '',
  note        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  used_at     INTEGER
);
CREATE INDEX idx_keys_status ON redeem_keys(status);

-- 解锁记录 / 兑换记录：某个访客（浏览器）用某个 key 解锁了某个测试
CREATE TABLE unlocks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_hash TEXT NOT NULL,                -- SHA-256(访客令牌)
  test_id      TEXT NOT NULL REFERENCES tests(id),
  key_id       INTEGER REFERENCES redeem_keys(id),
  amount       INTEGER NOT NULL,             -- 本次从 key 扣掉的额度（分）
  test_price   INTEGER NOT NULL,
  ip           TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (visitor_hash, test_id)
);
CREATE INDEX idx_unlocks_key ON unlocks(key_id);

-- 简单固定窗口限流
CREATE TABLE rate_limits (
  bucket   TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

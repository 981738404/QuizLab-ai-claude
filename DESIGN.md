# 趣味测试网站：技术方案与设计文档（v0.1）

## 1. 结论

- **不需要买服务器。** 用 Cloudflare Workers（同时托管网页和 API）加 Cloudflare D1（SQLite 数据库）。按现在的访问量，**免费额度够用，每年只花一个域名的钱（约 ¥70–90）**。
- **域名必须买。** Cloudflare 默认给的 `*.workers.dev` 地址在中国大陆基本打不开，必须绑定自己的域名。
- **兑换码（key）只存在服务器数据库里**，网页只负责把用户输入的码发给 API。校验、扣减、记录都在服务端完成，前端代码里没有任何可破解的逻辑。
- 已经做出可运行的骨架：首页分类（免费/付费 × 主题）、测试页、兑换弹窗三种分支、免费试做前 2 题、管理后台（登录、生成/作废 key、兑换记录、改价格/上下架）。全部在本地跑通测试。

## 2. 架构

```
手机/电脑浏览器
   │ HTTPS（你的域名，如 quiz.example.com）
   ▼
Cloudflare Worker（一个服务，全球边缘节点）
   ├─ 静态网页：React 单页应用（响应式，手机/电脑同一套）
   └─ /api/*：Hono 写的接口（测试列表、兑换校验、管理后台）
           │
           ▼
      Cloudflare D1（SQLite）：tests / redeem_keys / unlocks / rate_limits
```

| 部分 | 选型 | 理由 |
|---|---|---|
| 前端 | React + Vite，纯 CSS 响应式 | 轻量；以后做小程序时接口可以直接复用 |
| 后端 | Cloudflare Worker + Hono | 无服务器、免运维、按请求计费，免费版每天 10 万次请求 |
| 数据库 | Cloudflare D1 | 免费 5GB；SQL 好迁移（以后换 MySQL/Postgres 很容易） |
| 部署 | `npm run deploy` 一条命令 | 也可以绑 GitHub 自动部署 |

**备选方案：** Vercel + Supabase 也能做，但 Vercel 在大陆访问不稳定。Cloudflare 配上自定义域名，在大陆的可用性相对更好（只是速度一般）。

## 3. 部署与域名（问题 A）

### 3.1 第一阶段：先上线测试，不备案（推荐现在就做）
1. 注册 Cloudflare 账号（免费）。
2. 买域名，两种买法任选一种：
   - **Cloudflare Registrar**：按成本价，`.com` 约 $10/年（约 ¥75），买完 DNS 自动配好，最省事。需要外币卡。
   - **阿里云/腾讯云**：`.com` 首年几十元，需要实名认证。买完把 DNS 服务器改成 Cloudflare 给的地址。
3. 在本项目目录执行（详见 README）：
   ```bash
   npx wrangler login
   npx wrangler d1 create ptjob-testlist      # 把返回的 database_id 填进 wrangler.jsonc
   npm run db:init:remote                      # 建表 + 写入占位测试
   npx wrangler secret put ADMIN_PASSWORD      # 设置管理员密码
   npx wrangler secret put SECRET              # 设置 32 位以上随机字符串
   npm run deploy
   ```
4. Cloudflare 控制台 → Workers → ptjob-testlist → Settings → Domains & Routes → **Add Custom Domain**，填 `quiz.你的域名.com`。几分钟后 HTTPS 证书自动生效，把这个链接发给别人就能访问。

**成本：** 域名约 ¥70–90/年，其他全部免费。超出免费额度后，Workers 付费版是 $5/月。

### 3.2 第二阶段：做小程序或需要大陆高速访问时，要备案
- 微信小程序要求后端接口域名**必须经过 ICP 备案**，而备案的前提是有一台国内云服务器（腾讯云/阿里云轻量服务器，约 ¥50–100/年起，有新人活动）。备案免费，大约需要 1–3 周。
- 到那时有两种做法：
  - (a) 把 API 迁到国内（腾讯云 CloudBase，或轻量服务器跑同一套代码。数据库是 SQL，迁移成本低）；
  - (b) 只把国内服务器当作备案和反向代理用。
- **建议：** 如果确定要做小程序，现在就在阿里云/腾讯云买域名，提前启动备案。

## 4. 兑换码（key）设计（问题 B）

### 4.1 key 本身
- 格式：`XXXX-XXXX-XXXX-XXXX`，共 16 位。只用 31 个不易混淆的字符（去掉了 0/O/1/I/L），约 79 bit 随机性，暴力猜测不可行。
- 由服务端用加密安全随机数生成。用户输入时不区分大小写，空格和短横线随便加。
- **数据库只存 HMAC-SHA256 哈希和末 4 位**，明文只在后台生成时显示一次，可以复制或下载 CSV。这样即使数据库泄露，key 也不能直接拿来用。

### 4.2 数据表
| 表 | 关键字段 |
|---|---|
| `tests` | id（链接 slug）、title、theme（主题）、price（**单位：分**，0=免费）、content（题目+结果 JSON）、published |
| `redeem_keys` | code_hash、code_hint（末4位）、face_value（面值）、balance（余额）、status（active/used/void）、batch、note、used_at |
| `unlocks` | visitor_hash、test_id、key_id、amount（本次扣除）、test_price、ip、created_at。这张表同时就是"兑换记录" |
| `rate_limits` | 限流计数 |

### 4.3 校验流程（两步）
1. `POST /api/redeem/check {code, testId}`：**只校验、不扣减**，返回 `outcome`：
   - `exact`：面值 = 价格。前端紧接着自动调用 confirm，然后提示"兑换成功，是否开始测试？"
   - `higher`：面值 > 价格。弹窗问"是否用这个码解锁这个更便宜的测试？"，用户确认后才 confirm。
   - `lower`：面值 < 价格。**不扣减**，提示"余额不足，需补充值"，给三个选项：免费试做前 2 题 / 换一个兑换码 / 返回首页。
2. `POST /api/redeem/confirm`：用一条带条件的 `UPDATE ... WHERE status='active' AND balance=原值` 原子扣减，然后写入 `unlocks`。同一个码被并发或重复提交时，只会成功一次。

### 4.4 "解锁"记在哪：访客令牌
- 不要求用户注册。浏览器第一次访问时生成一个随机令牌，存在 localStorage，每次请求带在请求头 `x-visitor` 里。服务端只存它的哈希。
- 付费题目在服务端控制：没解锁时，接口只下发前 N 题，**结果解读不下发**，所以改前端代码也看不到付费内容。
- 局限：换浏览器或清缓存后解锁记录会丢失。后续可加"手机号/微信登录"把解锁绑定到账号（见第 7 节）。

### 4.5 安全措施清单
- ✅ 全站 HTTPS（Cloudflare 自动配置）
- ✅ 校验逻辑全部在服务端，前端不含 key 列表或校验算法
- ✅ 兑换接口按 IP 限流：每 10 分钟最多 20 次；管理员登录每 15 分钟最多 5 次
- ✅ key 足够长且随机；只存哈希；比对密码用常量时间比较
- ✅ 原子扣减，防止重放和一码多用
- ✅ 管理员会话用 HMAC 签名的 HttpOnly + Secure + SameSite=Strict Cookie，12 小时过期
- ⏳ 后续：Cloudflare Turnstile 人机验证（免费）、后台改为多账号 + 二次验证、操作审计日志

## 5. 需要你确认的业务规则（都可调整）

| 问题 | 当前默认 | 可选方案 |
|---|---|---|
| **key 面值 > 测试价格时，差额怎么处理** | **整张 key 用掉，差额不退**（`CHANGE_MODE=consume_all`），弹窗会明确告诉用户 | **储值卡模式**（`CHANGE_MODE=balance`）：扣掉测试价，余额留在码里，可以继续解锁别的测试。已实现并测试过，改一个配置项就能切换 |
| 面值 < 价格时能不能"补差价" | 不能叠加多个码，只提示获取更高面值的码 | 可以做"多个码合并"或"余额 + 新码"叠加 |
| 免费试做几题 | 前 2 题（`PREVIEW_COUNT=2`） | 每个测试可以单独设置 |
| 解锁有效期 | 永久（同一浏览器） | 可以设置 N 天有效 |
| "充值"入口 | 弹窗文字提示"联系我们" | 换成你的微信二维码、店铺链接等 |

## 6. 管理后台

- 地址：`/admin`，用单一密码登录（`ADMIN_PASSWORD`）。**这只适合测试阶段**，正式运营前要改成多账号。
- 功能：批量生成 key（面值、数量、备注渠道），导出 CSV；按状态筛选；作废 key；查看兑换记录（时间、测试、面值、扣除、访客、IP）；修改测试价格；上架/下架测试。
- **管理员免兑换：** 登录后台的浏览器打开任何付费测试都能直接做完，方便你自测。
- 题目内容目前通过 `seed/seed.sql` 维护，下一步可以加在线编辑。

## 7. 后续路线
1. 定题目内容和主题，替换占位数据；后台加题目编辑器。
2. 绑定域名上线，分发第一批 key 做小范围测试。
3. 加 Turnstile 人机验证、后台多账号。
4. 可选：用户登录（手机号/微信），解锁跟随账号。
5. 小程序：备案、复用同一套 `/api` 接口，前端用 Taro/uni-app 重写界面。

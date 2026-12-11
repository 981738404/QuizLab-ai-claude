# 趣味测试网站（兑换码付费）

Cloudflare Workers + D1 + React。设计说明见 [DESIGN.md](./DESIGN.md)。

## 本地运行
需要 Node.js 20 或更高版本。
```bash
npm install
cp .dev.vars.example .dev.vars        # 本地管理员密码和密钥，可以自己改
npm run db:init:local                 # 建表 + 写入 6 个占位测试
npm run dev                           # 打开 http://localhost:8787 ，后台在 /admin
```
改前端时想要热更新：一个终端运行 `npx wrangler dev`，另一个终端运行 `npm run dev:web`（打开 http://localhost:5173）。

## 部署到线上：用 Cloudflare 网页后台（推荐，不用装命令行）
1. Cloudflare 控制台 → Storage & Databases → D1 → Create，名字填 `ptjob-testlist`，复制 Database ID，填进 `wrangler.jsonc` 的 `database_id` 并提交。
2. Workers & Pages → Create → Import a repository → 选这个 GitHub 仓库：
   - Build command：`npm run build`
   - Deploy command：`npx wrangler d1 migrations apply ptjob-testlist --remote && npx wrangler deploy`（每次部署时自动建表、写入占位测试）
3. 部署完成后，进入这个 Worker → Settings → Variables and Secrets，添加两个 **Secret** 类型的变量：`ADMIN_PASSWORD`（后台密码）、`SECRET`（32 位以上随机串），然后重新部署一次。
4. Settings → Domains & Routes → Add → Custom Domain，绑定自己的域名（域名需要先托管在 Cloudflare）。

以后每次往 main 分支推送代码，都会自动部署。

## 部署到线上：命令行方式
```bash
npx wrangler login
npx wrangler d1 create ptjob-testlist          # 把输出的 database_id 填进 wrangler.jsonc
npm run db:init:remote
npx wrangler secret put ADMIN_PASSWORD         # 输入一个强密码
npx wrangler secret put SECRET                 # 输入 32 位以上随机串，可以用 openssl rand -hex 32 生成
npm run deploy
```
然后在 Cloudflare 控制台 → Workers → ptjob-testlist → Settings → Domains & Routes → Add → Custom Domain，填写你的子域名（比如 quiz.example.com）。
注意：域名要先托管在 Cloudflare 上；`*.workers.dev` 在中国大陆通常打不开，不要直接把这个地址发出去。

以后更新只需要执行 `npm run deploy`。
**不要轻易修改 SECRET**：它一改，所有已生成的 key 都会失效（key 的哈希是用它算出来的）。

## 目录
- `worker/index.ts`：全部 API（测试、兑换、管理后台、限流）
- `src/`：React 前端（`pages/Home` 首页筛选、`pages/TestPage` 做题、`components/RedeemModal` 兑换弹窗、`pages/Admin` 后台）
- `migrations/`：数据库结构；`seed/seed.sql`：占位测试数据
- `wrangler.jsonc`：配置。`CHANGE_MODE` 控制找零规则（consume_all 或 balance），`PREVIEW_COUNT` 控制免费试做题数

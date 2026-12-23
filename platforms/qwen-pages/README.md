# 伴圆 CRM 个人版 · 千问 Pages V43

本目录保存 2026 年 11 月 16 日发布的千问云端版开发副本。前端为 React、TypeScript 和 Vite，后端为单进程 Node.js。后端通过 Supabase 兼容 REST 服务读写 PostgreSQL，附件由平台对象存储提供。仓库根目录的 MySQL 安装命令与这里的数据库脚本分别使用。

[版本与差异](docs/release.md) · [开发说明](docs/development.md) · [历史变更](docs/changes.md) · [数据字典](database/dictionary.md) · [测试覆盖](docs/testing.md)

## 运行和构建

在此目录下使用 Node.js 24 与 npm，锁文件与千问工作区一致。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
node --test demo/import-example/fixture.test.mjs
HOST=127.0.0.1 PORT=8081 npm start
```

`npm test` 会调用构建脚本，再运行原工作区的七个测试文件。单独构建用 `npm run build`，产物位于 `.qw-pages/publish/`，包含前端资源、服务端入口、服务端模块和 npm 依赖清单。该命令只构建本地目录。启动后可打开 [本机首页](http://127.0.0.1:8081/) 和 [健康检查](http://127.0.0.1:8081/api/health)。上述检查不要求企业账号。实际登录和业务读写还需配置平台服务。

## 运行环境

[配置模板](.env.example) 中的凭证均为空，由运行环境注入。启用外部数据库时同时设置 `SUPABASE_URL`、`SUPABASE_ANON_KEY`、`SUPABASE_INSTANCE_ID`。留空时后端使用平台提供的本地数据库代理。普通 PostgreSQL 连接串不能直接替代 REST 地址。

- 钉钉接入使用服务端应用标识、应用密钥、组织标识及签名密钥。将 `CRM_PUBLIC_ORIGIN` 设为自己的 HTTPS 站点根地址，审批待办以此生成回跳链接。未设置时使用不可路由的示例域名。
- 在应用中配置 H5 首页、可信域名和回调路径 `/auth/dingtalk/callback`。组织成员、日历和待办分别按需授权。先用隔离组织验收身份映射、数据范围和回跳结果。
- 附件需提供对象存储服务地址、空间标识及密钥。MCP 凭证仅由服务端保管。环境文件、上传文件和真实会话不得提交。

## 在空库中加载示例

[建表脚本](database/schema.sql) 创建独立的 `crm_demo` schema。请使用一次性开发数据库和只有该库权限的账号。脚本没有删除、重建已有 schema 的步骤。先在终端将 `DEMO_DATABASE_URL` 指向该开发库，再执行以下命令。

```sh
psql "$DEMO_DATABASE_URL" -v ON_ERROR_STOP=1 -f database/schema.sql
psql "$DEMO_DATABASE_URL" -v ON_ERROR_STOP=1 -f demo/synthetic-seed.sql
```

[合成数据](demo/synthetic-seed.sql) 覆盖客户、联系人、商机、合同、发票、回款、核销、跟进和订单等 16 张表。示例合同 10,000 元，已收 6,000 元，待收 4,000 元。脚本会核对关键金额并同步序列，已有账号时拒绝加载。账号口令是无效占位符，供数据验证使用。正式登录需由管理员在目标环境配置。

[历史迁移](scripts/) 包括合同变更、审批转审和证据导入。完整快照已包含相应结构。历史环境升级时须先确认目标 schema 和现有版本。

## 测试客户证据导入

[七份 JSON 样例](demo/import-example/) 用两个虚构客户串联产品、项目、知识、沟通、行动和增量线索。上面的离线测试只读取样例文件。需要实际写入时，请为隔离测试库指定 REST 服务根地址 `CRM_IMPORT_URL`、开发凭证 `CRM_IMPORT_KEY`、有效负责人编号 `CRM_IMPORT_OWNER` 与批次号 `CRM_IMPORT_BATCH`。

```sh
node scripts/import-evidence.mjs demo/import-example --write-test-data
```

工具按外部键或来源指纹匹配数据，可能更新同名客户。仅在隔离开发库执行。输出汇总到终端，可用 `CRM_IMPORT_RECEIPT` 指定仓库外的全新回执文件。默认不读取财务汇总，确实需要时可追加 `--include-financial-totals`。测试脚本不会向钉钉发消息或连接生产环境。

公开副本保留开发代码、测试、合成数据、数据库结构与变更记录。真实业务数据、企业原件、平台凭证与原始打包文件保留在公开仓库之外。

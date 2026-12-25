# 变更记录

> 完整 Git 提交日志（42提交，含哈希与北京时间）见 [Git 日志](git-log-full.md)。提交信息均为平台自动 checkpoint（"checkpoint: save QW Page source"），下表按原工作区记录将功能映射到对应时间段，供查阅。

## 功能时间线（北京时间）

| 时间 | Git head | 功能 |
|---|---|---|
| 2026-11-15 22:04 | d103fa9 | init：创建 dynamic QW Page（NestJS原版→千问云端重建起点） |
| 11-16 08:48–09:08 | c04cd64…0a85c9a | 云端基础重建：server.mjs 路由/Supabase REST/会话鉴权/钉钉扫码OAuth/前端骨架 |
| 11-16 11:40–12:32 | c754fe3…9df1dee | CODEX 审查25条整改、逐条导入、全模块穿透详情/附件/记录选择器 |
| 11-16 13:47 | c488fa1 | 视觉重做（科技感蓝白金、立体阴影、铺满宽度无留白）发布 |
| 11-16 15:26–15:42 | 5023bf4…dbb5aec | 人员默认视角（default_scope）、钉钉工作台 H5 免登入口 |
| 11-16 17:18–17:42 | 1bdedd9…f7b5cdc | CODEX 客户互动证据导入、知识页五类 |
| 11-16 19:01–19:12 | 978a84e…0b4ee07 | 财务口径统一（contract.owner_id）、工作台时间筛选贯穿回款/合同、回款分析本年回款 |
| **11-16 20:04** | **67695f9** | **附件模块对象级鉴权（IDOR 修复）= V43 发布** |

## V43（HEAD 67695f9）相对上一版（0b4ee07）的代码变更

仅 `server.mjs`，+36 行：
- 新增 `objectOwnerId()` / `canAccessObject()` 助手（解析附件父对象负责人并鉴权）。
- 附件 sign-upload / 列表 / 注册 / 按ID下载 / 按路径下载 加入对象级权限校验，非授权 403。

## 结构迁移（scripts/ 与补充工具）

- scripts/migration-contract-changes.sql：合同变更/终止（contracts 价税拆分/terminated、customers.contract_count、approval_flows.form_fields、contract_changes 表）。
- scripts/migration-approval-transfer.sql：审批转审（approval_nodes.transfers）。
- scripts/migration-evidence.sql（补充）：证据导入结构（customers/products 外部键、knowledge_entries、follow_ups/action_plans 去重字段、evidence_import_log）。

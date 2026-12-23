# 测试与合成样例说明

## 一、原有测试（来自工作区，已名称脱敏）

位置：`tests/`，共7个文件，随源码归档。运行方式（在工作区或装好依赖的副本）：

```bash
npm ci --ignore-scripts
npm test          # = npm run build + node --test tests/*.test.mjs
npm run typecheck # tsc --noEmit
```

| 测试文件 | 类型 | 覆盖 |
|---|---|---|
| runtime.test.mjs | 集成 | 从 .qw-pages/publish 启动服务，验证 healthz/静态资源/启动门禁（无需数据库） |
| xlsx.test.mjs | 单元 | 无依赖 OOXML 导出器（inlineStr/数值/转义） |
| storage.test.mjs | 单元 | 平台存储路径清洗/信封解包纯函数 |
| allocation.test.mjs | 单元 | 客户批量分配规则纯函数 |
| handover.test.mjs | 单元 | 客户整体交接规则纯函数 |
| contract-change.test.mjs | 单元 | 合同变更/终止规则纯函数（12项） |
| approval-transfer.test.mjs | 单元 | 审批转审规则纯函数（13项） |


本版夹具均为合成内容。第一个测试先构建可独立运行的发布目录，再在只读副本中用生产依赖检查首页和健康接口。另见[数据库演示与导入工具](../README.md)。

# Manbo Forge 0.33.0 · 项目协同与长会话优化

已发布 Windows x64 预览版。请从[统一预览下载入口](https://dl.manbo.cloud/preview)下载，并核对[该版本公开校验记录](https://github.com/dolou12388/manbo-forge/blob/abaccca4ccdb1a68515e17c923174a8fb43c6462/release-keys/v0.33.0-bootstrap.json)。

<!-- client-notes -->
- 项目可启用多 Agent 协同。需要配置 Git 时会先征求同意，拒绝后仍可使用单 Agent 和子代理。
- 成员可保留独立会话，通过任务摘要、未读提醒和快捷导航跟进讨论与实施。
- 在独立工作树中实施任务，可查看差异、核验结果，再决定是否合并。优化长会话按需加载和滚动稳定性。
<!-- /client-notes -->

## 升级与回退

升级前建议退出应用并备份会话数据。首次创建成员时会备份原会话文件并启用新版存储格式。旧版无法直接读取新格式。回退前请另存当前数据，恢复升级前的备份会丢失备份之后的更改。

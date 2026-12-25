# Windows 预览版发行

适用 Windows x64、项目锁定的 Node 与 Bun、已准备的 Electron 和 NSIS 构建环境。普通源码开发仍可使用 README 中的未签名构建流程。以下示例版本仅用于演示，不表示已经发布。

```powershell
bun run release --version 0.18.5 --plan
bun run release --version 0.18.5
```

第一条只检查参数并显示计划。第二条执行类型检查、全套项目单元和原生集成测试、安装器构建和文件核对。指定版本通过 --version 注入安装器和应用，工作树中的 package.json 不会被自动改写。发布前自行同步项目版本和发行说明。构建器准备好本地缓存后可用 ELECTRON_BUILDER_OFFLINE=true 限制其联网。

每次都在 D:\Manbo-Releases 下创建独立的 manbo-installer-preview-* 目录，可使用 FORGE_RELEASE_ROOT 指定其他本机目录。只有 --resume 加完整候选路径才会复用现有结果。锁文件 .forge-preview.lock 防止同一输出根内并发执行。异常退出后先确认相关进程已结束，再人工处理遗留锁。

## 本地候选

candidate.json 记录版本、源码提交、构建时工作区状态、安装包、blockmap 和未签名草稿的大小及摘要。工作区有未提交改动时仅可用于测试，不能用于正式发布。恢复时核对候选、源码状态、编译策略和摘要。签名清单必须经实际客户端解析器验证。请勿上传 latest.unsigned.yml、整个构建目录、日志或签名材料。

## 维护者发布

仅支持独立 preview 通道。先阅读 [签名与升级迁移](UPDATE-TRANSITION.md)、[对应源码](THIRD_PARTY_SOURCE.md) 和 [签名状态](SIGNING.md)。有发布权的维护者使用受控本机终端与仓库外单独审核的驱动。FORGE_RELEASE_PROVIDER 指向该可信模块的绝对路径，不从下载的安装包或 PR 选取驱动。普通用户无需设置。禁止向 CI 提供生产凭据。

```powershell
bun run release --version 0.18.5 --publish
# 恢复时按实际输出替换路径
bun run release --version 0.18.5 --resume '<候选目录>' --publish
```

没有 --publish 不会调用驱动。发布需源码已提交、干净工作树、交互终端和逐阶段确认。先检查 candidate.json、候选安装体验、来源材料与签名模式。SEAL 触发本地封签，DRAFT 允许发布独立校验记录并向 CNB 草稿上传，PUBLISH 公开预览版，SWITCH 切换预览下载入口。确认文本须包含本次版本号。各阶段状态写入 events.jsonl。暂停后用相同版本和目录恢复，已完成的远端操作先核对。

## 故障处理

校验失败时停止，不覆盖既有资产。公开附件必须先经匿名完整下载、摘要和范围请求验证。切换前审核站点变更，切换后验证页面、入口、正式公钥和清单。验收失败时尝试恢复切换前的配置。远端状态不明时必须先检查实际生效版本。回退下载入口不会撤回已公开的 CNB 版本，也不能让见过新清单的客户端降级。此时应用更高版本进行修复。

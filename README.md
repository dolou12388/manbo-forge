# Manbo Forge

[文档导航](DOCUMENTATION.md) · [版本说明](DOCUMENTATION.md#版本说明) · [权限与审批](DOCUMENTATION.md#权限与审批)

Manbo Forge 是面向 Windows 的开源 AI Agent 桌面客户端，基于 OpenCode SDK 构建，接入 ManboAPI 提供的对话与图像模型。它在同一个桌面工作空间内组织项目、聊天、工具操作和多 Agent 协同。

当前公开预览版为 **0.33.0**，详见[项目协同与长会话优化](RELEASE-0.33.0.md)。上一公开预览版为 [0.32.6](RELEASE-0.32.6.md)。当前源码候选 [0.33.1](RELEASE-0.33.1.md) 待发布。实际可下载版本以预览下载页为准。本仓库仅包含客户端源码及构建、测试所需的材料，不含 ManboAPI 服务端、账户数据库、部署配置或生产凭证。

## 下载与安装

- **最新预览版**：[说明与下载](https://dl.manbo.cloud/preview) · [直接下载安装器](https://dl.manbo.cloud/download/preview) · [对应源码](https://dl.manbo.cloud/preview/sources)
- 历史 0.18.3 下载：[dl.manbo.cloud](https://dl.manbo.cloud/)
- 发布附件：[CNB Releases](https://cnb.cool/manbo-forge/releases) · [0.33.0 固定版本](https://cnb.cool/manbo-forge/releases/-/releases/tag/v0.33.0) · [对应客户端源码](https://github.com/dolou12388/manbo-forge/tree/10368d6229a1a895e89e31568be4c884d21995b2) · [公开校验记录](https://github.com/dolou12388/manbo-forge/blob/abaccca4ccdb1a68515e17c923174a8fb43c6462/release-keys/v0.33.0-bootstrap.json)

适用于 Windows 11 x64（其他 Windows 版本未在本次源码发布中确认）。下载对应版本的 Setup EXE，核对发布页面公布的完整性校验值（SHA-256），按安装向导选择目录。为了兼容既有安装与历史数据，内部可执行文件仍名为 `Manbo Agent.exe`。

**安装前请核对来源。** 0.18.3 不支持自动更新。自 0.18.4 起，预览客户端使用固定公钥验证 Ed25519 更新清单和安装包完整性，安装仍需确认。首次安装请对照[预览下载页](https://dl.manbo.cloud/preview)所列对应版本的 GitHub 校验记录核对 SHA-256。

0.33.0 安装器采用 Ed25519 发行清单验签，没有可信 Windows Authenticode 签名，Windows 可能提示未知发布者。请勿关闭系统防护或导入来历不明的证书。无法确认来源时不要运行。详见[签名策略](SIGNING.md)和[版本目录](DOCUMENTATION.md#版本说明)。

## 快速开始

1. 首次启动选择 ManboAPI 账号授权登录，或填写自己的 API Key。客户端使用 `https://api.manbo.cloud/v1` 获取可用模型并发起对话。账号授权会在浏览器打开官方授权页面；核对地址后再确认。
2. 新建独立会话或选择一个本地项目，再选择对话模型。独立会话使用自己的工作目录，可在「设置 → 常规」选择默认位置。
3. 描述目标。输入 `/` 可选择当前启用的技能、MCP 工具或已有搜索命令，输入 `@` 可选当前项目内文件和目录；选择只加入草稿，发送前可移除。Agent 可以按需阅读项目、搜索、提出文件编辑、执行 PowerShell 命令、访问网页或协同其他 Agent。引用不授予新权限；带引用的回合不自动协同或向外部搜索转发，需另外发起。
4. 默认权限下，文件写入和终端命令需要确认。0.32.2 的完整访问需重新明确确认一次：当前有效授权下可执行普通本机开发命令，高风险操作受限制，独立工具保留审批。它不是操作系统沙箱，只对可信项目启用。全局默认在「设置 → 常规」更改，输入栏权限仅影响当前会话。详见[权限与审批](DOCUMENTATION.md#权限与审批)。
5. 在设置中管理模型、协同成员、Skills、MCP、网页及电脑操作能力。模型调用（包括自动摘要标题、协同及定时任务）可能产生 ManboAPI 费用，详见账户使用量。
6. 点击输入栏的上下文圆环进入「上下文与记忆」，查看输入预算、最近实际用量与 SDK 估算。自动压缩默认开启，可随时关闭。取得阈值与估算用量后，面板会显示距离自动压缩还有多少空间。压缩会调用当前模型，可能产生额外费用。项目记忆默认关闭。开启后，可用“项目约定：界面默认显示中文”或“待办：补齐验收记录”这样的单条消息标注事项。会话结束一轮后，在「上下文与记忆」里审阅候选，编辑并保存后才写入项目记忆。
7. 从侧栏「定时任务」新建计划，核对目标会话、模型、时间与次数后启用，或确认立即运行一次。历史与审批可在任务管理器查看。应用关闭/休眠期间不执行；恢复后错过的发生暂停，不自动补跑，普通未来计划仍保留。失败/拒绝/中断请检查记录再手动处理。

## 功能

| 模块 | 说明 |
| --- | --- |
| 项目与会话 | 项目分组、项目右键在资源管理器中打开、会话历史、搜索、设置中的归档/恢复、自动总结式标题、手动重命名；支持单条会话永久删除与已单独归档会话的批量删除，需明确确认并先移除关联定时计划。不会删除项目文件。 |
| 消息回复、修改与撤回 | 消息操作栏在鼠标悬停或键盘聚焦时显示，时间取已有记录并按本地时区显示；未记录的历史时间不补造。用户气泡下同级显示回复、修改与可用的撤回。可信的最新普通文字轮次可原位编辑、预览确认并恢复可核验的文件修改及原生上下文，再发送修改后的问题。较早或带复杂引用/附件等消息可明确将修改后的文字作为新消息发送，不删除后续历史。外部副作用、后续修改或结果未知时不承诺回滚。任务进度提醒默认开启，可在常规设置关闭。 |
| 成果预览与交付 | 在会话右上角打开「成果」。自动列出经核实的文件写入与已完成的生成图片；成功终端命令明确声明且实测有变化的既有输出文件也可交付。项目会话还可选择当前项目文件。可切换历史版本、对比文本、打开只读窗口或导出所选版本的原文件。在 0.33.1 源码候选中，HTML 成果默认用内置浏览器交互，可改用系统浏览器；PDF 可缩放和跳页，Office 按可提取的标题、幻灯片或工作表浏览。 |
| 图像生成与编辑 | 在「设置 → 常规」主动开启（默认关闭），独立选择当前凭证可用的生图模型。支持 ManboAPI 图像生成与单张参考图编辑；每次付费调用均需明确审批。生图移交后台后可以继续聊天；完成的图片回到原消息，可预览、导出或继续编辑。旧设备登录需要重新授权图像操作。详见[开启生图](RELEASE-0.26.0.md)和[后台任务说明](RELEASE-0.27.3.md)。 |
| 使用情况与计费 | 账户/Key 余额与消费明细，以及可切换近一年和按月的消费日历热力图；仅依据接口实际返回的近期消费记录，未知日期不是零用量。 |
| 截图与标注 | 从输入框截取区域、窗口或当前内置浏览器页，标注后加入草稿，确认后发送。[使用说明](RELEASE-0.25.0.md) |
| 后台分工（开发中） | 在「手动协同」配置两位助手，核对输入框上方的两项分工后，点「前台分工」或按 Enter 等待主模型汇总。点「后台分工」可继续聊天，保存完成后原消息展示每位助手的报告摘录或失败状态。摘录在本地生成，不额外请求模型。展开「协同」查看报告，也可单独停止成员或停止整组。会产生额外模型用量。 |
| 后台检索（开发中） | 输入 `/search 公开关键词` 或 `/github 仓库名`，点击「后台检索」。可继续聊天，在任务管理器查看状态，或在原消息停止。直接按 Enter 仍以前台方式检索。 |
| 媒体库 | 跨会话查找、收藏、复用和批量导出生成图片，管理加密文件与旧图迁移。详见[媒体库说明](RELEASE-0.29.0.md)。 |
| 图片输入 | 粘贴、选择静态 PNG/JPEG/WebP，或拖入会话内容区（空白、消息及输入区）加入草稿，可排序、预览和再次引用。自动依据 ManboAPI 模型目录识别视觉能力；未知时可主动发送一轮，不自动探测或换模型，明确不支持时阻止图片并保留草稿。 |
| 文件输入 | 支持文本、代码、CSV/TSV、PDF、DOCX/XLSX/PPTX、旧 DOC/XLS/PPT 的安全文本子集、RTF、ODT/ODS/ODP；可直接读取当前工作区文档，也可拖入附件、预览及再次引用，无需视觉模型或安装 Office。扫描页不自动 OCR，不执行宏、外链、嵌入对象或公式。详见[格式与限制](desktop/attachments/document-common-formats.md)。 |
| Agent Runtime | OpenCode SDK 原生会话、流式输出、任务停止与独立执行 |
| 快捷引用 | `/` 预选可用技能和已连接启用的 MCP 工具，`@` 查询/浏览当前项目相对路径。键盘或鼠标选择仅加入可删除的会话草稿；发送时重新校验，技能按明确选择加载，文件/目录仍通过普通工具按需读取，MCP 仍需逐项确认。切换会话/模型/账号或重启后须重新选择临时引用。 |
| 长任务 | 普通文字任务接近本轮调用上限时优先验证并留出最后一次答复。发送给模型时，相同参数、相同内容且至少 1,024 个字符的重复项目读取只保留最后一份全文，原始工具历史保留。审批和停止规则不变。 |
| 上下文与压缩 | 依据所选模型的准确目录能力或明确本地保守预算显示上下文；最近实际模型 token 与 SDK 估算分开。普通文字会话默认开启的自动压缩使用本会话同一模型，完整保留可见聊天及原生工具历史，模型使用 SDK 摘要与近期保留记录，不重放旧工具角色、不执行压缩工具；压缩失败保留旧检查点，不自动重试。 |
| 项目记忆 | 按登录身份、项目和规范根隔离的事实、决策、待办；用户明确新增/更正/删除/启用和来源核验，主模型只读取同项目少量匹配记录，引用可见。启用后，单独发送“继续”或“下一步”时，如果有来源指向当前会话的待办或决策，优先从中取最多两条。带有具体任务的请求仍按内容匹配。候选只在本地从当前会话最近 20 条消息中匹配明确标注的用户文字，最多显示三条。不会自动保存，也不会向助手或第三方检索发送记忆正文。 |
| 定时任务 | 任务管理器内配置单次、每天固定时区或固定间隔（最短 15 分钟），指定目标会话/项目与该会话的当前模型、次数上限、运行历史及本地通知。应用运行时调度，错过不补跑，失败/中断暂停；不继承完整访问权限。 |
| 工具操作 | 文件读写与搜索、精准编辑、多文件补丁、Git Diff、撤销、前台与后台 PowerShell 任务 |
| 协同 | 在输入区快捷切换不协同、自动协同或手动协同；未配置时先询问是否前往设置。按模型和成员能力分工、查看进度与成员沟通；依赖调度支持最多6项有向无环任务、并行数上限、真实依赖成果共享、拟改文件冲突核对、本地Token预算及显式只读续做。协同成员仍只读，主 Agent 按原审批执行文件修改；实际模型费用以服务端计费为准。协同仅对下一条主动发送给模型的消息生效。 |
| 调研 | 公共 GitHub 仓库检索、网页搜索、来源标识、基于同一证据集的多模型分析；来源标识不等于全自动事实核验 |
| 网页与电脑 | 内置浏览器、受控页面交互及手动接管；对受支持的 Windows 窗口进行受控操作 |
| 扩展 | Skills、项目指令（AGENTS.md）与 MCP |
| 账号 | API Key 或支持的设备授权登录、模型目录、余额及用量 |

> 重要：Manbo Forge 会根据批准的操作使用当前 Windows 用户权限，不应将应用审批视为操作系统级安全隔离。不要授权陌生命令、未知 MCP 服务或不可信网页操作，不要将口令、API Key、私钥等发给模型。详见 [SECURITY.md](SECURITY.md) 和 [PRIVACY.md](PRIVACY.md)。

启用可信预览更新策略的安装版在启动、运行期间每 30 分钟及休眠恢复/重新联网时自动检查签名清单；只有经验证的较新版本才在账户右侧显示提示。下载与安装仍由用户明确发起，安装受任务和完整性校验限制；默认开发构建的更新策略仍禁用。

## 从源码构建

### 环境

- Windows 11 x64，PowerShell
- Bun **1.4.2** 与 Node.js **24.16.0**，均可在 PATH 中执行
- Git（获取源码）；可选离线 HTTPS 回归还需要 OpenSSL 命令（Git for Windows 通常自带；亦可设置 `MANBO_TEST_OPENSSL`）。
- 使用 `bun.lock` 锁定的依赖（Electron **45.8.2**）。首次获取依赖、Electron 及打包工具需要网络；测试自身不需要真实账号或模型费用。

在仓库根目录执行：

```powershell
bun --version
node --version
bun install --frozen-lockfile --registry https://registry.npmjs.org
bun run prepare:electron
./run.ps1 test
bun run check
bun run build
```

开发模式运行（将启动真实应用，无自动注入测试数据；存量安装和开发模式共用本地应用身份，请避免同时开启）：

```powershell
bun run desktop
```

正常开发模式可能连接 ManboAPI，读取现有的本地应用资料。只验证代码时，请用离线测试入口而不是已登录的实际应用。主动发起在线模型测试、登录或对话需自行提供合法凭证，并确认可能的用量费用。不要将凭证写入源码。

### 构建未签名 Windows 安装包

```powershell
$env:MANBO_OUTPUT = Join-Path $PWD ('manbo-installer-' + [guid]::NewGuid().ToString('N'))
bun run installer
```

输出包含在新建目录 `manbo-installer-*/release/` 中，并带有安装包摘要清单。使用明确的新建输出目录，防止覆盖本地安装或此前产物。该命令仅构建本地候选包，不自动安装或发布，也不会启用正式自动更新。发布二进制还需要完成独立的签名、依赖许可和分发审查。

### 预览版发布

维护者可用 `bun run release --version 0.18.5 --plan` 查看发布流程。默认仅构建本地候选。正式操作、验收和中断恢复见 [预览版发行说明](RELEASING.md)。

### 源码结构

| 路径 | 内容 |
| --- | --- |
| `desktop/` | Electron 主进程、UI、IPC、工具审批、Agent worker、浏览器运行时、构建与离线测试 |
| `desktop/assets/` | Manbo Forge 图标资源 |
| `src/` | ManboAPI 接入与基础 SDK 测试工具 |
| `package.json` / `bun.lock` | 开发依赖与锁文件 |

开发贡献：[CONTRIBUTING.md](CONTRIBUTING.md)。安全问题：[SECURITY.md](SECURITY.md)。

## 许可证

本仓库中 Manbo Forge 的原创客户端源码采用 [MIT License](LICENSE)。所使用的第三方库、运行时和组件遵循其各自的许可证，详见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)；对应源码版本、重链接方法与发布所需源材料见 [THIRD_PARTY_SOURCE.md](THIRD_PARTY_SOURCE.md)。MIT 不代表所有打包组件均采用 MIT，也不自动赋予 ManboAPI 服务的访问、使用或再分发权限。

## English

Manbo Forge is an open-source Windows AI agent client powered by OpenCode SDK and ManboAPI. It provides project-based conversations, reviewable file and terminal actions, multi-agent coordination, source-aware research, controlled browser/desktop interaction, Skills and MCP.

The client source is MIT-licensed; third-party components retain their own licenses. See the Windows build instructions above. Published v0.18.3 installers are unsigned and have updates disabled. The preview channel introduced in 0.18.4 at https://dl.manbo.cloud/preview uses a separately pinned Ed25519 update channel; this is not Windows Authenticode trust. The default local build still disables updates. Tool approvals are application-level controls, not an OS sandbox.

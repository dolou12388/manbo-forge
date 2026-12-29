# 0.29.0 媒体库（开发中）

在侧栏打开「媒体库」即可浏览当前账号各个会话已完成的生图和编辑版本。可以按日期、项目或收藏筛选，也可以搜索会话名称、模型、图片引用和用户消息。只显示仍可通过原会话校验的图片。归档、撤回或删除会话后，相关图片会从列表中隐藏。项目目录失效时需要先恢复原目录。

## 使用图片

- 打开缩略图可查看大图、尺寸、模型和不同版本。原始用户消息最多显示前 2000 个字符，实际生图提示词可能与之不同。
- 「添加到当前对话」和「用图片新建对话」只将图片加到草稿。确认发送后，图片才会随消息提交给对话模型。
- 「定位原消息」返回来源会话。「继续编辑」在来源会话准备对应版本的编辑指令。需要先启用图像工具，每次付费调用仍要审批。
- 勾选图片可以一次导出最多 100 个版本。导出的是未加密 PNG，请选择合适的目录。遇到同名文件会跳过，完成后显示实际成功数量。

## 存储与旧图

打开「媒体库 → 存储」查看占用和新图目录。默认使用应用数据目录中的账号专属子目录。更改目录只影响后续新增文件，已有文件仍在原位置，请保留旧目录。相同内容可共用一个加密文件。每个账号的独立媒体文件容量为 1 GiB，每个会话最多 64 个版本。生成前会检查容量、磁盘可用空间和写入权限。

旧图可以直接查看。点击「迁移」会将旧图逐张复制到媒体库，校验完成后才切换该版本的引用。中断后可以再次点击迁移。选择「恢复旧图到会话」可以在旧格式容量允许时将迁移过的图片恢复为内嵌数据。新生成的媒体库图片无法由旧版客户端直接读取。降级前请先导出重要图片。

删除会话后，无引用的加密文件仍可能占用空间。确认「清理无引用文件」后才会移除这些文件。归档和隐藏版本仍有引用时会受到保护。媒体文件依赖本机加密会话记录，只复制图片目录无法恢复图库。

## 终端

终端日志会遮盖更多凭证字段。长任务建议可识别含 server 路径或 Debug 构建配置的常规命令。完整访问下仍需确认的管道、复合命令和变量展开会显示具体原因。

## 后台工作与会话体验

- 支持主动后台公开检索、手动协同分工，结果保留在原会话，不抢焦点。后台协同当前限制为指定只读工具；不自动开放后台 MCP。
- 新会话的工作空间选择位于输入框上方，已有会话保留工作区入口而不重复显示目录条；附件、截图放入输入框左侧加号菜单，权限与发送等沿用原有安全规则。
- 兼容 Chat 正文中可见的 `<think>` 标签，将其从回复正文分离至默认折叠的操作记录；已有代码示例不受影响。仅展示接口已经公开提供的文本/摘要，不提取隐含推理。
- 底部运行统计显示本会话的请求步数、实测平均输出速率、已取得回执的累计 Token 与缓存命中比例；缺失数据时明确显示未知/部分，原生 SDK 当前窗口估算与最近一次实测用量分开展示。压缩和切换会话时按对应最新窗口显示，不将本地预算或历史累计用量冒充模型实际上下文。
- 常规设置默认 Chat，可手动切换 Responses（仅适用于授权普通 API Key 且 ManboAPI 目录明确支持的模型）。两协议保持原生 SDK 会话、权限、附件、用量与不重试策略。同轮不透明加密续调数据仅在内存中绑定，不输出、不写入会话；缺失必要数据时不执行相关工具。当前设备登录凭证不具备 Responses 接口权限，不能切换；后端授权能力需另行更新。

## 布局与响应性能

- 输入框下方运行指标分为轮次/速度、用量/缓存、上下文三组，等距居中对齐；窄面板自动换行，空会话的圆环单独居中。悬浮明细可通过键盘查看和 Esc 关闭。
- 已显示的历史 Markdown 回复不再随输入或流式内容更新全部重新解析；引用及浏览器链接仍遵守当前会话和权限。
- 首次续聊旧版（无原生 SDK 快照）时仅整理能容纳的最近连续历史，保持原 64,000 字符 JSON 上限、省略数量和迁移内容不变。
- 在隔离合成数据测试中，48 轮会话的输入布局刷新中位耗时 42.1→8.5 ms，单次尾部流式更新的 Chromium 脚本耗时 41.3→10.8 ms；800 条旧消息的迁移上下文构造为 515.127→0.305 ms（实际 Electron 入口各一次，非整轮模型耗时）。这些不是整机或所有会话的性能承诺。
## 动态上下文窗口

- 通过经过认证的模型目录获取当前授权路由可以保证的上下文容量。定价目录、模型名称或历史曾成功的请求不用于推断硬上限。目录按身份、模型、协议及有效期校验；同一运行保持其获准的容量，凭证刷新后重新获取。
- 区分模型总窗口、最大输入/输出和当前工作输入、单次输出额度。依据可信工作输入窗口提前约 10%–15% 自动压缩，最近内容和原生历史保留；自动压缩不增加后台并发付费请求。
- 输入区直接展示当前使用量与可信工作窗口，悬浮显示已知分类、估算/实测来源与准确容量，设置内高级预算按需展开。未取得可信容量时只显示未知及实际已知用量，内部保守保护不冒充模型规格。现有审批、附件、模型费用和快照安全上限仍独立生效。
- 动态容量需要 ManboAPI 网关提供实际路由的可信登记。未查证的第三方路由不预置数字；即使官方同名模型上限更高，也不能当作网关已验证规格。
## 未知上下文自适应

- 未获验证容量的模型默认使用 256,000 Token 估计工作输入窗口，预留独立输出额度；它不是模型真实容量。上下文与记忆设置支持按模型/协议调整工作窗口及恢复自动，不能越过已获证或已观测的本地保护上限。
- 仅在普通文字轮第一次请求收到明确、非流式 HTTP 400 上下文拒绝，且本轮未产生输出或调用工具、未发生审批/副作用、自动压缩开启时，先保存本地调整，再允许原生 SDK 一次摘要和原用户消息恢复。第二次超窗、摘要失败、模糊错误、部分流、取消、保存失败及私密附件等任务均不自动重跑。Chat 和 Responses 实际离线 SDK 都验证了单一原用户消息和原生 ID。
- 从严格识别的拒绝信息推导更小输入上限；没有可靠数字时谨慎缩小估计窗口，不宣称模型真实容量。调低的结果绑定认证范围、模型和协议，合法刷新及冷启动保留，跨账号不继承，不自动扩大。上游仍可能产生请求/摘要费用，不表示零计费。网关真实容量优先，现有网关无需先上线才能使用估计窗口。

## Local performance optimization (not published)

- Long chats use scoped stream updates and render history on demand. Periodic progress saves are coalesced; idle native workers, media previews and thumbnail buffers are retired within the existing lifecycle.
- Large-session storage keeps the existing Windows/Electron safeStorage encryption and introduces an atomic encrypted index plus immutable encrypted pages. Unchanged records are reused, queued writes preserve call-time snapshots and durable acknowledgement barriers, and invalid/missing parts fail closed. Small legacy profiles remain readable. See [storage and backup compatibility](SESSION-STORAGE.md); a paged profile is not safe to open with an older client.
- On a synthetic 33.1 MB logical archive, three durable saves per round reduced median capture time from 88.29 ms to 5.65 ms, last acknowledgement from 390.75 ms to 19.84 ms and encrypted bytes written from 99,393,921 to 426,492. First conversion took 1.14 s versus 0.15 s for a legacy full save. This is a controlled storage benchmark, not overall application speed. Long-run stability is subject to the separate four-hour test described in [the soak harness](desktop/verify-storage-soak.md).

## Local stability optimization (not published)

- Explicit tool approvals, file journal checkpoints and approved outcomes request flushed encrypted writes before execution/acknowledgement. Storage failure remains fail-closed; ordinary read/stream progress retains regular atomic saves.
- Concurrent independent text turns with the same strictly recognized context refusal may each recover once after the same scoped reduction is durably committed. A stale, invalid, more restrictive, cancelled or already-executing turn is not admitted. The native two-session offline regression preserves both IDs and original user messages with one summary per session and no tools or replay.
- The soak fixture now distinguishes the pre-commit summary's Stop control from the Send control and asserts exactly one actual send action. Short multi-cycle/real idle probes passed; no four-hour acceptance is asserted.

## Local interaction optimization (not published)

- Composer and message edits respect Windows/Chromium IME composition, prevent repeat Enter submission and accidental Send-to-Stop double-click, and keep existing drafts safe from welcome suggestions. Deliberate single-click Stop, Ctrl/Shift behavior, slash picker and per-session isolation remain unchanged.
- Sidebar and account menus focus their entries, support arrow/Home/End/Tab/Escape, and restore the trigger when applicable. Rename uses a native modal with focus containment, real cancellation, IME-safe editing and single submission; settings returns focus to its entry. Existing visual design and controls are preserved.
- Real Chromium/Electron before/after fixture checks cover two widths at 150% scaling and actual keyboard/mouse events. Very early reference jumps in extremely long transcripts may still expand a large range; bounded two-way virtualization is a separate future optimization, not included here.

## Manual acceptance fixes (not published)

- Reasoning effort is scoped to the conversation, exact model, grant and protocol. Chat permits explicit standard values when no capability catalogue is declared (the gateway may convert or reject); default omits the field, declared restrictions are respected, permitted Responses routes translate the field, and failures never silently retry or substitute a setting. Tool continuations and bounded same-turn overflow recovery retain the admitted value; auxiliary jobs use the default. Actual upstream execution of a manually selected value has not been inferred from HTTP success.
- Operation previews keep the latest truthful tool status without automatic expanding/collapsing long terminal output on each update; user-expanded detail remains live and real approvals/errors visible. Mouse clicks no longer outline the message container; keyboard navigation retains focus-visible styling. Compact context estimates keep the approximation sign, removing the redundant suffix.
- AGENTS.md guidance loads root-to-target scopes. Single files up to 32 KiB and 48 KiB immediate combined content use the existing direct path. Larger applicable files can be offered as sequential, encoded-size-bounded Unicode pages, with a turn/scope/file-identity/hash-bound opaque cursor. Local safety reads are capped at 512 KiB; total injected guidance remains 64 KiB and may be further limited by the admitted model budget. A missing/changed/oversize/unread page cannot authorize a tool; compaction invalidates proof. File and terminal brokers verify the complete applicable proof again just before first side effect, after approval, and do not interrupt an already-started rollback. No silent truncation or bypass.
- Actual 45 KiB synthetic nested instructions reconstructed all four pages byte-for-byte, then one ordinary approval and one edit. Wrong, replayed or stale cursors, approval-time edits and interrupted or incomplete guidance do not execute. No paid calls or real project files modified during verification.

## Interactive model timeout recovery (not published)

- Single model HTTP request deadline changes from 60 to 120 seconds. In an explicitly admitted interactive text turn, a local timeout before response headers may repeat the identical admitted HTTP payload up to five times (six physical requests). Each has a fresh deadline, without the former outer 60-second streaming guard cutting retries short; the full interactive turn allows up to 15 minutes, including previous work. Prior admitted tool executions are not repeated. Model usage records physical sends, while the native step limit remains logical. A timed-out upstream may already have charged the request.
- No retry after any returned HTTP response (including a partial/failed SSE body), a user stop, non-timeout connection error, HTTP error, unauthorized context or uncertain tool result. Attachment, scheduled, collaboration, compaction and background summary paths retain single-send semantics and their prior overall limits. An ambiguous timeout followed by a context-size rejection is not evidence for automatic compaction recovery. Chat and permitted Responses share the same raw request boundary; no model/protocol fallback.
- Offline real SDK fixture accelerates the 120-second timer and trips any remaining 60-second guard: an earlier tool is executed once, five retries of its next identical model request recover, permitted Responses recovers after two retries, exhausted attempts stop at six, explicit cancel stops at one, and auxiliary admission rejects retry. No real paid network calls; this is not validation of gateway timeout behavior or actual upstream billing.

## 客户端摘要

<!-- client-notes -->
- 媒体库可查找、复用和批量导出生成的图片。
- 可将公开检索和只读协同转到后台，结果回到原会话。
- 长对话按需渲染，大型会话按页加密保存。
- 普通对话模型请求单次限时 120 秒；符合条件的超时最多自动重试 5 次，不重复执行已获准的工具。
<!-- /client-notes -->

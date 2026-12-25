# 从临时更新到双重签名更新

截至 2026-12-25，0.18.4 预览版已公开发布并启用独立 Ed25519 自动更新，公钥及固定版本摘要可公开核实；正式 Windows Authenticode 签名仍未获得，SignPath 免费签名申请已提交，等待审核。以下同时说明当前已验收的临时更新和将来的单向双签迁移；默认源码构建仍禁用更新。实际发布、版本及校验值见 [0.18.4 发布记录](RELEASE-0.18.4.md)。

## 迁移步骤

| 阶段 | 当前及目标信任要求 |
| --- | --- |
| 旧版 0.18.3 | 自动更新禁用。用户需要从官方发布渠道手动取得首个含固定 Ed25519 公钥的新安装包，并通过可信渠道独立核实其来源及完整性。不能从未知软件或未验证清单建立新信任根；不能绕过 Windows 安全警告。 |
| 临时模式（已上线） | 固定 Ed25519 公钥验证发布清单；清单将应用身份、信任模式、公钥 SPKI SHA-256 摘要、HTTPS 更新源及指定重定向主机与更新内容绑定，并声明完整安装包的摘要和大小。当前固定临时更新源为 `https://dl.manbo.cloud/updates/preview/`。安装前验证并保护待运行文件，阻止检查后被替换。临时模式仅允许完整包下载，尚未获得可信 Windows Authenticode 签名保障，不使用来自旧的不可信安装缓存进行差分更新。 |
| 迁移至双重签名模式 | 从临时更新源取得由已有可信 Ed25519 密钥签署的迁移清单，明确指定目标信任模式、正式更新源 `https://dl.manbo.cloud/updates/stable/`、Authenticode 发布者及证书 SHA-256 指纹，保留同一 Ed25519 公钥及相同重定向主机白名单。目标必须通过清单签名、完整性、实际有效且受信任的 Windows Authenticode 签名验证及固定身份匹配，失败不继续安装。将对应的签名迁移清单和安装包公布于临时更新源，迁移目标安装包自身固定正式更新源。 |
| 已安装双重签名版本 | 目标版本自身固定双重签名策略及正式更新源，仅接受满足双重验证要求的后续更新，不接受仅 Ed25519 的更新声明或静默回退至临时信任模式。 |

临时模式与迁移目标将在设置界面清楚显示；安装仅由用户主动请求，并经过应用界面确认及系统原生确认对话框。临时目标明确提示缺少可信 Authenticode 验证；双重签名迁移目标不得误用临时模式的验证结果。后台检查或下载不应自动退出应用执行安装。

## 受控构建与独立封签

以下为维护者后续执行经批准版本发布时的命令框架。公开预览策略见 [release-keys/preview-policy.json](release-keys/preview-policy.json)，官方发布必须沿用已有公钥与独立受控签名流程；不得生成第二个密钥覆盖既有信任根。版本号仅作示例，已发布版本不可重复覆盖。

### 1. 生成或选择专用发布公钥（仅维护者离线操作）

正式发布密钥应在用户确认的独立、受操作系统 ACL 保护、非同步且非 Git 目录中一次性生成并离线备份。下面是命令示例，**不能在 GitHub Actions、项目目录、普通构建机或日志中执行来生成正式私钥**。指定目录必须已经设置为仅授权签名人可访问，并且两个目标文件都不存在。命令不打印私钥。

```powershell
# 仅在受控签名机运行一次；替换为已经授权保护的绝对目录
$env:MANBO_KEY_DIR = '<受保护的外部密钥目录>'
node -e 'const fs=require("node:fs"),p=require("node:path"),c=require("node:crypto");const d=process.env.MANBO_KEY_DIR;if(!p.isAbsolute(d)||!fs.statSync(d).isDirectory())throw Error("Protected directory required");const a=p.join(d,"release-private.pem"),b=p.join(d,"release-public.pem");if(fs.existsSync(a)||fs.existsSync(b))throw Error("Refusing to overwrite keys");const k=c.generateKeyPairSync("ed25519");fs.writeFileSync(a,k.privateKey.export({type:"pkcs8",format:"pem"}),{flag:"wx"});fs.writeFileSync(b,k.publicKey.export({type:"spki",format:"pem"}),{flag:"wx"})'
Remove-Item Env:MANBO_KEY_DIR
```

仅将 release-public.pem 复制到构建环境。不要生成第二套密钥替换已安装客户端公钥；丢失、泄漏或轮换需要独立审核的手动信任引导。Windows 上不能仅依赖 Unix 文件 mode 模拟 ACL；应先检查实际目录权限。发布公钥 SPKI SHA-256 与安装包哈希可公开记录，私钥和任何备份均不得上传。

### 2. 用外部公钥配置构建预览版本

构建机只收到公钥和经过审核的 HTTPS 重定向主机精确清单（与发布代理实际跳转链一致，不能用通配符或关闭 TLS 验证）。配置字段完整示例：

```powershell
$policyPath = '<外部目录中的新 policy.json>'
$public = Get-Content -Raw -Encoding UTF8 '<release-public.pem 的路径>'
$redirectHosts = @('<经核验的第一个公开 HTTPS 重定向主机名>')
$policy = @{
  mode='ed25519'; enabled=$true; appId='cloud.manbo.agent'
  productName='Manbo Forge'; exeName='Manbo Agent'; artifactPrefix='Manbo-Agent'
  publicKey=$public; feed='https://dl.manbo.cloud/updates/preview/'
  redirectHosts=$redirectHosts
}
if (Test-Path -LiteralPath $policyPath) { throw 'Use a fresh policy path' }
[IO.File]::WriteAllText($policyPath, ($policy | ConvertTo-Json -Depth 5), [Text.UTF8Encoding]::new($false))
```

```powershell
# 构建阶段：只读取公开策略，不使用 Ed25519 私钥。
$env:MANBO_OUTPUT = Join-Path $PWD ('manbo-installer-' + [guid]::NewGuid().ToString('N'))
bun desktop/installer-build.mjs --policy '<绝对路径：公开策略 JSON>' --version 0.18.4
```

启用更新的候选构建产出的 `release/latest.unsigned.yml` 只是未签名草稿，不能作为正式更新清单上传。对候选、第三方分发义务、签名状态和策略完成独立审核后，在受控签名环境中运行：

```powershell
# 封签阶段：绝对路径指向已审查的独立构建目录与受保护外部密钥文件。
bun desktop/seal-release.mjs --stage '<绝对路径：manbo-installer-* 候选目录>' --sign-key '<绝对路径：受保护外部 Ed25519 私钥文件>'
```

封签流程检查实际安装包及其签名状态、摘要、大小、blockmap、构建时注入的公开策略和私钥对应的公钥，只有通过方可原子生成签名的 `release/latest.yml`。临时模式下载完整安装包；不需要此前版本的差分材料。未来迁移时须在同一个可信 Ed25519 签名链路上明确目标 Authenticode 证书身份，且实际目标程序必须满足对应的可信签名校验。

私钥必须从公开源码、构建/发行附件、CI 配置、普通日志、应用安装目录中排除；CI 不需要生产私钥。私钥文件仅在严格限制访问的签名环境中提供，并单独保护备份。封签后最终产物还需独立核验才可授权公布；不得上传或使用未签署的草稿作为更新源。

## 安全边界

此设计不能证明未签名初始安装包的发布者身份，因此初次取得含固定公钥的安装包依然需要独立的可信来源和核实步骤。Windows 可能对未签名程序显示风险提示；来源无法确认时请停止，不要关闭系统防护，不要导入测试根证书。

迁移防降级指正常更新通道中的签名及信任策略验证，并不保证阻止用户手动运行任意旧 EXE。Windows 用户权限或系统遭入侵、发布签名密钥泄露、任意修改已安装应用等情形超出这些更新检查的安全边界。若发布密钥泄露，应停止发布并通过可信渠道组织独立恢复流程。

发布前还需独立完成真实签名、验证、安装迁移、异常回归、第三方许可证与分发审查；源码准备、离线测试通过或下载入口可用均不等于获得正式发布资格。

正式启用时，仅将经独立验收的 latest.yml、版本化 Setup EXE 与 Setup EXE.blockmap 放入对应发布通道。不要上传 latest.unsigned.yml、编译/签名记录、私钥或其他构建目录。预览通道和正式通道不得交叉指向不匹配模式；迁移时两个通道可提供**完全相同的经签名迁移清单和安装包字节**，预览客户端采用签名的 stable 目标策略完成迁移，而正式客户端随后仅接受符合其编译策略的正式清单。发布序号只增不减，同版本不得重新签发不同内容。

客户端在经过固定公钥验证的清单上记录本地最高已见发布版本、目标信任模式及清单摘要。精确同一清单的重试（含首次安装版对应的清单）允许；低于已见发布的回放、同版本重新签发不同内容、正式目标返回临时模式均失败关闭。该记录只增加拒绝条件，不是信任根，也不声称抵抗能够篡改本地应用和系统的同用户高权限进程。启动安装前再次核对固定文件路径/身份与哈希，并使用 Windows 只读共享文件句柄锁定安装包；有运行任务、未保存状态或确认前后版本/模式变化时拒绝启动。

发布日期字段受签名保护，但当前没有外部可信时间戳或透明发布日志，因此不能证明服务器没有隐藏一个从未见过的更高版本。防重放的保证是拒绝低于当前安装版本或本地已验证最高发布的清单，拒绝同版本不同签名内容；不能保证在服务器阻断或隐瞒更新时仍知晓全球最新版本。保持 Windows 自身安全防护以及可信的系统环境。

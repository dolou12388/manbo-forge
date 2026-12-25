# Manbo Forge 0.18.4 预览版发布记录

发布于 2026-12-25。Windows x64，独立 Ed25519 临时更新通道已上线。此版本不是 Windows Authenticode 正式签名版，也不是 SignPath 已批准的产品。

## 用户安装与升级

- [预览版说明及下载](https://dl.manbo.cloud/preview)
- [直接下载安装包](https://dl.manbo.cloud/download/preview)
- [对应源码、第三方许可及校验值](https://dl.manbo.cloud/preview/sources)
- [公开公钥](https://dl.manbo.cloud/preview/public-key.pem)
- [独立 GitHub 校验记录](https://github.com/dolou12388/manbo-forge/blob/f84dd2d20bc4f32e8f57f29bc8f9d1d74bdfaf09/release-keys/v0.18.4-bootstrap.json)

0.18.3 或更早的禁用更新构建无法自动获取本版。先通过上述可信入口手动下载一次 0.18.4，核对 SHA-256 后按安装向导安装，再打开设置中的更新检查。已安装 0.18.4 应正常显示当前版本为最新；后续版本须通过签名清单、完整性检查及用户明确安装确认。

首次手动安装需自行确认可信来源。Windows 可能提示未知发布者，禁止关闭系统安全保护或导入来历不明的证书。临时 Ed25519 发布签名不等于可信 Windows 代码签名。

## 版本与校验

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| Manbo-Agent-Setup-0.18.4-x64.exe | 161538629 | `3958C7ADF81CF6513217409355E13B1C358ADB6D886F6384A52AAF379D204044` |
| Manbo-Agent-Setup-0.18.4-x64.exe.blockmap | 168666 | `F8C6E3CBACD7CA89747438BB52DC665A3A7E98A06F4BFCF03B1910C8F4BF204D` |
| latest.yml | 895 | `3F79437AA382CC8950196B4B852E3069906020FF6C1FBF4769D3B98E3BE9965B` |

安装器约 154.1 MiB，Authenticode 状态 NotSigned。公钥 SPKI SHA-256：`DBA52F78F8F3B512BAEA88BE39DE37F4BC467075981978F26A723C55E6255F9B`。

下载后可在 PowerShell 执行：

~~~powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\Manbo-Agent-Setup-0.18.4-x64.exe'
~~~

与固定独立记录而不仅是下载站自身显示的摘要比较。任何不符都应停止安装。

## 安全与验证

- 预览清单：`https://dl.manbo.cloud/updates/preview/latest.yml`。独立 Ed25519 签名绑定版本、应用身份、公钥指纹、更新源、跳转主机、精确安装包及差分图摘要。临时版仅全量下载，安装前锁定文件并再次验证；不得接受无签名、篡改或已知旧版本清单。
- 正式稳定更新源：`https://dl.manbo.cloud/updates/stable/`。待 SignPath 等正式签名方案验证完成后才启用；现在 latest.yml 返回 404 属预期。隔离实测从临时模式迁移双签并拒绝回到临时模式，但未声称正式证书已获批。
- 已通过真实隔离 NSIS 升级、篡改及回放拒绝、会话保留、取消安装、同版本公网检查，以及 [最终构建源码的 Windows CI](https://github.com/dolou12388/manbo-forge/actions/runs/51707411141)。正式安装历史数据及 ManboAPI 生产服务未在该次发布中变更。
- 对应源码以 [固定源码提交](https://github.com/dolou12388/manbo-forge/tree/d49585b6f32034a141b716ffe7cb7d4a2eeb94ca) 为准；CNB v0.18.4 作为 prerelease 发布，19 个附件全部匿名下载并匹配 SHA-256/512。16 份对应源码及元数据合计约 510 MiB，可按需单独下载。
- 自有客户端以 MIT 许可发布。第三方保留各自许可证。WebKit 对应 JSCOnly 源与 FFmpeg patched source 已提供，历史 NSIS 插件许可及 OSI 状态的限制见 [第三方对应源码说明](THIRD_PARTY_SOURCE.md)。未声明所有上游库均为 MIT，未声明 SignPath 审核已通过。

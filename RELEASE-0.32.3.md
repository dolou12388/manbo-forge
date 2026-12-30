# Manbo Forge 0.32.3 · 文档读取与交互修复

已发布 Windows x64 预览版。请从[统一预览下载入口](https://dl.manbo.cloud/preview)下载，核对[该版本公开校验记录](https://github.com/dolou12388/manbo-forge/blob/0005b2483557e40e62f11a6ac307001d457681dd/release-keys/v0.32.3-bootstrap.json)。

<!-- client-notes -->
- 修复长回复及流式输出时用户主动滚动、文本选择或操作记录点击受到自动跟随干扰的问题。
- 终端成功生成或覆盖明确声明且实际有变化的文件后，可通过核验过的文件卡打开或导出，不将不可用的沙箱链接当作交付。
- 新增当前工作区文档直接读取，支持 PDF、DOCX、XLSX、PPTX、DOC、XLS、PPT、RTF、ODT、ODS、ODP 的有界本地文字提取。
- 旧 DOC 97–2003、XLS BIFF8、PPT 当前幻灯片、RTF 与 ODF 采用受限文本读取，不执行宏、公式、嵌入对象或外部资源，不自动 OCR。
- 项目侧栏右键新增在资源管理器中打开。
<!-- /client-notes -->

文档直接读取、附件与静态成果预览共用本地有界解析能力；不要求安装 Office，不上传原始文档给模型。仅允许当前任务及有效工作区/授权路径，提取的文本按请求及预算发送。旧二进制 Office、RTF/ODF 的兼容范围是受限纯读子集，不保证完整布局、图形、样式或所有版本、变体。公式仅在受支持条件下读取已缓存结果，不重新计算。受保护、加密、含风险对象或无法验证的复杂文档可能保留为本地引用；不会冒充成功。扫描 PDF 无自动 OCR。宏容器及未验证的专有格式不纳入支持范围。[具体格式与限额](desktop/attachments/document-common-formats.md)。

更新保持现有 Ed25519 固定公钥验签，安装仍需用户确认，并非 Windows Authenticode 签名。

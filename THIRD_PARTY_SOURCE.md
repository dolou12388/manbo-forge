# 第三方对应源码与重新构建 / Third-party corresponding source

Manbo Forge 自有客户端源码采用 MIT；第三方组件适用各自许可，参见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。独立 ManboAPI 服务端不在本仓库的分发范围内。

**0.18.4 preview 已发布：** [Manbo Forge 对应源码索引](https://dl.manbo.cloud/preview/sources) 列出 16 份已公开的对应源码、构建元数据与来源说明，共 534,897,011 字节；[CNB 发行页](https://cnb.cool/manbo-forge/releases) 同时提供附件。每个公开附件已实际匿名完整下载并核对 SHA-256/SHA-512。WebKit 归档为固定 JSCOnly 对应源码（明确排除不属于分发库的根测试/网站资产，完整上游取源方法见元数据），FFmpeg 归档为固定 Chromium fork 加 Electron 九项补丁。未重新编译并声明逐字节相同。历史 NSIS 插件的 OSI 资格不确定，已如实记录；不声明 SignPath 审核通过。

| 组件 | 版本、固定源码及构建入口 |
| --- | --- |
| Manbo Forge | 安装包标识的发行 commit/tag 的完整客户端源码、锁文件、构建脚本及 source archive，不含独立服务端或私有发布密钥 |
| Bun | 1.4.2，744846f844374847c902b5e7fd59b4342a51ef99；[源码归档](https://github.com/oven-sh/bun/archive/744846f844374847c902b5e7fd59b4342a51ef99.tar.gz)、[许可](https://github.com/oven-sh/bun/blob/744846f844374847c902b5e7fd59b4342a51ef99/LICENSE.md)、[官方 Windows 构建说明](https://bun.com/docs/project/building-windows) |
| JavaScriptCore / WebKit（Bun 静态链接） | 2e2aa2290fac856d6f451ceacb58f7f5b44dd057；[Bun 固定配置](https://github.com/oven-sh/bun/blob/744846f844374847c902b5e7fd59b4342a51ef99/scripts/build/deps/webkit.ts)、[对应 Bun fork 固定源码](https://github.com/oven-sh/WebKit/tree/2e2aa2290fac856d6f451ceacb58f7f5b44dd057)；[精确 autobuild 标签](https://github.com/oven-sh/WebKit/releases/tag/autobuild-2e2aa2290fac856d6f451ceacb58f7f5b44dd057)、[LGPL 2.0 原文](https://github.com/oven-sh/WebKit/blob/2e2aa2290fac856d6f451ceacb58f7f5b44dd057/Source/JavaScriptCore/COPYING.LIB) |
| TinyCC（Bun 静态链接） | 05f0fafaa3be31e31d7b4b5c17dc60f62c991171；[Bun fork 源档](https://github.com/oven-sh/tinycc/archive/05f0fafaa3be31e31d7b4b5c17dc60f62c991171.tar.gz)、[固定配置与构建代码](https://github.com/oven-sh/bun/blob/744846f844374847c902b5e7fd59b4342a51ef99/scripts/build/deps/tinycc.ts)、[Bun 补丁](https://github.com/oven-sh/bun/tree/744846f844374847c902b5e7fd59b4342a51ef99/patches/tinycc) |
| Electron | 45.8.2，829b69e8cb3579771a0412e5ba35f46aabc55de8；[源码档含补丁](https://github.com/electron/electron/archive/829b69e8cb3579771a0412e5ba35f46aabc55de8.tar.gz)、[发行包与对应版本](https://github.com/electron/electron/releases/tag/v45.8.2)、[DEPS 与补丁 hooks](https://github.com/electron/electron/blob/v45.8.2/DEPS)、[Windows 构建指引](https://www.electronjs.org/docs/latest/development/build-instructions-windows) |
| Chromium（Electron） | 156.0.8078.159，cabfd9f86d24cac5d80b14fe5922086df8517f4d；[对应标签源码](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.159/)、[DEPS镜像](https://github.com/chromium/chromium/blob/156.0.8078.159/DEPS)、[Electron Chromium 补丁](https://github.com/electron/electron/tree/v45.8.2/patches/chromium)；对应依赖以该版 DEPS 获取 |
| FFmpeg（Electron 独立 DLL） | Chromium fork 9db86ce5b5b454dfc96c435f9f0723012980c37f；[固定源码](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/9db86ce5b5b454dfc96c435f9f0723012980c37f/)、[源码归档接口](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+archive/9db86ce5b5b454dfc96c435f9f0723012980c37f.tar.gz)、[Electron本版9项补丁及顺序](https://github.com/electron/electron/blob/v45.8.2/patches/ffmpeg/.patches)、[补丁配置](https://github.com/electron/electron/blob/v45.8.2/patches/config.json)、[官方 FFmpeg 分发许可说明](https://ffmpeg.org/legal.html) |
| Node.js（Electron） | v24.24.0，5ce7963b998f5e944b6f18def1dbe23e7e2e164d；[Node.js 对应上游源码](https://github.com/nodejs/node/tree/5ce7963b998f5e944b6f18def1dbe23e7e2e164d)、[Electron 本版 Node 补丁](https://github.com/electron/electron/tree/v45.8.2/patches/node) |
| NSIS 及压缩模块 | NSIS 3.0.4.1 builder-binaries，fac48dd35372e2d25b7a2d20478ace2cc6df4d50；[NSIS 3.04 原始源包（1.7 MB）](https://sourceforge.net/projects/nsis/files/NSIS%203/3.04/nsis-3.04-src.tar.bz2/download)、[源工具版本与调整脚本](https://github.com/electron-userland/electron-builder-binaries/tree/fac48dd35372e2d25b7a2d20478ace2cc6df4d50)、[许可证/LZMA例外](https://nsis.sourceforge.io/Docs/AppendixI.html) |
| NSIS 附加资源／插件 | nsis-resources 3.4.1，6fac0e5d0ad9f6c66741b40e5fb160540e167415；[资源版本](https://github.com/electron-userland/electron-builder-binaries/tree/6fac0e5d0ad9f6c66741b40e5fb160540e167415)、[NsProcess](https://nsis.sourceforge.io/NsProcess_plugin)、[UAC](https://nsis.sourceforge.io/UAC_plug-in)、[WinShell](https://nsis.sourceforge.io/WinShell_plug-in)、[StdUtils](https://nsis.sourceforge.io/StdUtils_plug-in)。以实际使用和分发的版本、源码与许可为准。 |

## 对应源码获取

- 发行方应从上述固定官方仓库/commit 准备完整对应源归档。对于无法直接生成自动 archive 的上游大仓库，可以在独立目录初始化 Git，使用官方 remote 和精确 commit 的 shallow fetch（例如 git fetch --depth=1 --no-tags <official-remote> <commit>），核对 FETCH_HEAD SHA 后生成无私有历史的源码快照。WebKit 精确官方标签和 Chromium FFmpeg 精确提交已通过官方 Git 协议验证存在；不能用浮动分支或不明镜像替换。
- 发行页应说明 FFmpeg 源档与依据 Electron v45.8.2 应用的九项补丁及实际 GN/编译配置的关系。若来源树含其他 DEPS 依赖，构建所需精确源码及其许可亦要可取得。

## 重新构建和 LGPL 组件修改权利

- resources/app/agent.exe 由 Bun 将 JavaScript/TypeScript 与 Bun 运行时合并编译。Bun 自身 MIT，但静态链接 WebKit / JavaScriptCore（LGPL 2.0）与 TinyCC（LGPL 2.1）的许可独立。获取固定的 Bun、WebKit 和 TinyCC 源及补丁；根据 Bun 1.4.2 的对应 Windows 构建文档，令 WebKit checkout 对应提交，例如运行上游文档的 bun sync-webkit-source、bun run build:local，并按该平台实际工具链编译修改后的库与 Bun。
- 从客户端对应发行源和锁文件安装依赖；在 PowerShell 将 MANBO_RELINK_BUN 设置为自己重新构建的 Windows x64 Bun 的绝对 canonical PE 路径（普通文件，非链接或 junction），再运行 bun desktop/compile.ts --production，例如：

  ```powershell
  $env:MANBO_RELINK_BUN = "X:\your-bun-build\bun.exe"
  bun desktop/compile.ts --production
  Remove-Item Env:MANBO_RELINK_BUN
  ```

  该选项仅用于编译时，不修改运行时信任策略；默认生产构建路径不变。Bun 1.4.2 已支持 [compile.executablePath](https://bun.com/blog/release-notes/bun-v1.3.6)（CLI --compile-executable-path），可指定自编 Bun 作为编译基底。选择明确、经验证的编译基底，避免重新下载官方预编译运行时替换自编版本。
- ffmpeg.dll 是独立共享库，完整对应源取自表中的 Chromium FFmpeg fork，加上该 Electron 版本的所有 FFmpeg 补丁和实际编译配置。不能替代为任意 FFmpeg 版本。根据 Electron DEPS/hooks 和该发行配置重新生成 DLL，并在自己控制的独立环境内使用 ABI 兼容的修改版。
- NSIS、压缩模块和插件分别适用各自条款，LZMA 的特殊链接例外不免除其他组件的声明、源提供或获取说明。
- 我们不禁止用户为自身使用修改并重新链接 LGPL 组件，也不限制为调试这些修改所需的逆向工程。自行编译/修改的产物不继承官方签名或更新信任，官方更新校验不限制自行构建。
- 安装包应包含 Electron LICENSE.electron.txt、LICENSES.chromium.html、第三方 notices 和适用的 LGPL 2.0/2.1 原文；源下载页列出准确的对应源码、补丁及可重新生成发行组件的构建指令。

[GNU Library GPL 2.0](https://www.gnu.org/licenses/old-licenses/lgpl-2.0.html) · [GNU LGPL 2.1](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html) · [FFmpeg 分发清单](https://ffmpeg.org/legal.html) · [Bun 许可及重新链接说明](https://bun.com/docs/project/license)
## 随安装器分发的 NSIS 组件

- Nsis7z 插件来自官方 Nsis7z 19.00 发布包，已将其中 x86-unicode 的 DLL 与锁定的 Electron Builder NSIS 资源逐字节核对；对应插件源与 7-Zip 19.00 源包应在预览对应源码索引提供。
- StdUtils 1.14（PE 文件版本 1.1.4.0）由其作者授权，保留其 LGPL 2.1 原文与 NSIS 插件澄清说明。相应源版本在预览对应源码索引提供。
- elevate.exe 使用 Johannes Passing 的 Elevate 1.0，保留原 MIT 许可证及实际可执行文件标注的版权归属。该工具来自锁定的 NSIS 3.0.4.1 构建资源，未使用其他发布者的同名程序。
- 7-Zip、StdUtils、Elevate 原始许可和说明随应用一并分发，详见 `third_party/nsis-plugins/` 与 `third_party/elevate-jpassing-1.0/`。提供相应源包及构建材料的入口为 [预览对应源码](https://dl.manbo.cloud/preview/sources)；正式发布前必须实际验证这些附件可下载。
- UAC 插件采用官网 ZIP 所附 zlib 许可证，DLL 与锁定构建资源匹配。
- WinShell 官方页面将其列为 Freeware，未随当前官方 ZIP 找到可核实的开源许可证或源码；nsProcess 历史插件的确切旧版源码及独立许可须进一步核实（官方项目页面提供 1.6 Unicode 版本资料，Oracle VirtualBox 7.2 许可手册记录该版本的 zlib 条款）。这些组件沿用 Electron Builder 的锁定 NSIS 资源；不声明它们均为 MIT、均获 OSI 批准，亦不声明已经满足 SignPath 的所有项目资质。后续正式签名审查须确认或替换不符合要求的组件。
## P68.2 · 文档提取隔离 worker

- PDF.js 6.5.438：官方 [Mozilla PDF.js 精确源码提交 0a4153349dc473ba950fc17941c5ca7eda43c1de](https://github.com/mozilla/pdf.js/tree/0a4153349dc473ba950fc17941c5ca7eda43c1de)，官方 [npm 发行物](https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz)（SHA-256: 7461aefcd27c4ef0dd76f9ca5760f09466eb6b3f934432670c12132e7b3d6faa；完整性与 bun.lock 一致）。本客户端使用 legacy/build/pdf.mjs、legacy/build/pdf.worker.mjs 与 168 个 cmaps/*.bcmap 的固定字节，构建时压缩 JS 并内嵌 CMap；保留原始 Mozilla 版权头（Copyright 2024 Mozilla Foundation）、Apache-2.0 和 CMap 许可。提供精确使用范围的源材料归档 pdfjs-dist-6.5.438-legacy-worker-source.tar.gz（实际输入 JS、CMap、原文许可与来源；不是整个 PDF.js 上游源码，也不含未分发的 PDF 字体/WASM/Canvas/viewer；完整上游源码可通过上方精确提交获取）。
- PDF.js 的 legacy JS 已预打包 [core-js 3.51.0](https://registry.npmjs.org/core-js/-/core-js-3.51.0.tgz)（MIT，SHA-256: 2a7abc3121a44b75acdf02b9bdd7408e22633f70f422fc0bd5b9e00abb17bb31）。原安装包内两份 legacy JS 的版本与作者字符串均已核对。另嵌入 Brotli decoder、OpenJPEG/JBIG2/PDFium/QCMS JavaScript glue 及模块；其许可来自同一 PDF.js 精确提交的 [external/brotli](https://github.com/mozilla/pdf.js/tree/0a4153349dc473ba950fc17941c5ca7eda43c1de/external/brotli)、[external/openjpeg](https://github.com/mozilla/pdf.js/tree/0a4153349dc473ba950fc17941c5ca7eda43c1de/external/openjpeg)、[external/jbig2](https://github.com/mozilla/pdf.js/tree/0a4153349dc473ba950fc17941c5ca7eda43c1de/external/jbig2)、[external/qcms](https://github.com/mozilla/pdf.js/tree/0a4153349dc473ba950fc17941c5ca7eda43c1de/external/qcms)。保留这些模块及 wrapper 的 MIT、BSD、Apache 许可原文；不宣称未复制的单独 WASM 实现或原生 Canvas 模块属于此 worker。源归档包括本客户端实际构建输入，不声称已重编所有上游解码器。
- sax 1.8.1：官方 [sax-js 精确源码提交 aeec4bd556e4ba3607ca3fc380a218ebade68c18](https://github.com/isaacs/sax-js/tree/aeec4bd556e4ba3607ca3fc380a218ebade68c18) 及 [npm 发行物](https://registry.npmjs.org/sax/-/sax-1.8.1.tgz)（BlueOak-1.0.0，SHA-256: 1a2d92ca6e5cae746f3e984cd74cb486cdb06b26d7787bff9b0235fc0d70e0e7；完整性与 bun.lock 一致）。
- 0.24.0 静态成果预览使用上述同一官方 npm 发行物的 `build/pdf.min.mjs`、`build/pdf.worker.min.mjs`、`cmaps/*.bcmap` 与 `standard_fonts/*.{ttf,pfb}` 及原文许可。通过 `desktop/artifact-preview-pdf-assets.mjs` 原字节嵌入，不修改字体或 PDF.js，另附构建输入及[逐文件 SHA-256](third_party/pdfjs-dist-6.5.438/PREVIEW-INPUT-SHA256.txt)。运行 `node scripts/p72-preview-source.mjs` 核对，传入新 `.tar.gz` 输出路径生成可重现补充包（SHA-256 `1e35cfae266ae597bae5a5f5b1c76c72b2efcaf0bc643df25cdf6ad2dd148d06`）；勿以早期仅面向文字提取的归档代替本版材料。字体上游源码/使用条款以 [PDF.js 外部字体材料](https://github.com/mozilla/pdf.js/tree/0a4153349dc473ba950fc17941c5ca7eda43c1de/external) 和随包的 [Liberation](third_party/pdfjs-dist-6.5.438/LICENSE_LIBERATION)、[Foxit/PDFium](third_party/pdfjs-dist-6.5.438/LICENSE_FOXIT) 为准。
- Acorn 8.15.0：完整访问下的受限只读验证脚本解析器；MIT，锁文件已固定的 [npm 发行物](https://registry.npmjs.org/acorn/-/acorn-8.15.0.tgz)，SHA-256 `e46eae89bd9761f16d1d25563b837b55b4b78f3ece06ee0b9789cb2644f523b3`。对应 [上游固定源码 6dc537416ad628b3959b3ff963fbdcfdb380e0a3](https://github.com/acornjs/acorn/tree/6dc537416ad628b3959b3ff963fbdcfdb380e0a3)，随包保留 [MIT 原文](third_party/acorn-8.15.0/LICENSE)。已比较实际安装的 dist JS/MJS 和许可证，均与锁定发行物一致。
- 源材料入口仍为 [预览对应源码](https://dl.manbo.cloud/preview/sources)，具体每版地址、内容、校验值以该版本发布索引为准。0.22.2 使用的 Bun/JavaScriptCore/TinyCC/Electron/FFmpeg/NSIS 版本与原预览发布相同；仅在新版实际安装包、旧对应源材料的精确版本和校验值一致时复用。新增的 PDF.js/sax/core-js 源材料与旧附件分列，不意味着许可义务发生额外 LGPL 再链接变更。
- 重建文档 worker：bun install --frozen-lockfile 后执行 bun desktop/attachments/build-document-worker.mjs，生成单独 build/document-worker.cjs。实际安装包必须包含对应 third_party 原文和 provenance.json；发布审核核对归档、实际文件闭包、声明和锁文件。公开源代码或本地开发不代表 Windows Authenticode 或 SignPath 审核已经通过。

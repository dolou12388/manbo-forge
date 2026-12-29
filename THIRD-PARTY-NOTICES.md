# 第三方版权与许可 / Third-party notices

本仓库的 MIT 许可只覆盖项目有权发布的自有代码。第三方包、图标库、运行时和工具分别受其原有条款约束。来源文件未重新授权。以下表格基于本版的安装清单与锁文件，版本范围以 `bun.lock` 为准；这不是最终 Windows 二进制的完整 SBOM 或合规认证。

| 直接依赖 | 核对版本 | 包声明许可 | 用途 | 原始许可 |
| --- | --- | --- | --- | --- |
| `@opencode/plugin` | 2.6.7 | MIT | runtime | [LICENSE](third_party/opencode-2.6.7/LICENSE) |
| `@opencode/sdk` | 2.6.7 | MIT | runtime | [LICENSE](third_party/opencode-2.6.7/LICENSE) |
| `diff` | 10.0.1 | BSD-3-Clause | runtime | [LICENSE](third_party/diff-10.0.1/LICENSE) |
| `electron-updater` | 6.8.12 | MIT | runtime | [LICENSE](third_party/electron-updater-6.8.12/LICENSE) |
| `acorn` | 8.15.0 | MIT | verification script parser | [LICENSE](third_party/acorn-8.15.0/LICENSE) |
| `htmlparser2` | 8.0.2 | MIT | runtime | [LICENSE](third_party/htmlparser2-8.0.2/LICENSE) |
| `js-yaml` | 4.1.1 | MIT | runtime | [LICENSE](third_party/js-yaml-4.1.1/LICENSE) |
| `lucide-react` | 1.96.0 | ISC | runtime | [LICENSE](third_party/lucide-react-1.96.0/LICENSE) |
| `react` | 18.3.1 | MIT | runtime | [LICENSE](third_party/react-18.3.1/LICENSE) |
| `react-dom` | 18.3.1 | MIT | runtime | [LICENSE](third_party/react-dom-18.3.1/LICENSE) |
| `react-markdown` | 10.1.0 | MIT | runtime | [license](third_party/react-markdown-10.1.0/license) |
| `remark-gfm` | 4.0.1 | MIT | runtime | [license](third_party/remark-gfm-4.0.1/license) |
| `pdfjs-dist` | 6.5.438 | Apache-2.0 + bundled Adobe CMap notices | isolated PDF text worker and static page renderer | [LICENSE](third_party/pdfjs-dist-6.5.438/LICENSE), [CMap LICENSE](third_party/pdfjs-dist-6.5.438/LICENSE_CMAPS) , [Mozilla copyright](third_party/pdfjs-dist-6.5.438/LICENSE_MOZILLA_NOTICE) |
| core-js（由 PDF.js legacy 预打包） | 3.51.0 | MIT | legacy JS polyfills | [LICENSE](third_party/core-js-3.51.0/LICENSE) |
| `sax` | 1.8.1 | BlueOak-1.0.0 | strict Office XML parsing | [LICENSE.md](third_party/sax-1.8.1/LICENSE.md) |
| `@types/bun` | 1.4.0 | MIT | build | [LICENSE](third_party/types--bun-1.4.0/LICENSE) |
| `@types/react` | 18.3.33 | MIT | build | [LICENSE](third_party/types--react-18.3.33/LICENSE) |
| `@types/react-dom` | 18.3.7 | MIT | build | [LICENSE](third_party/types--react-dom-18.3.7/LICENSE) |
| `electron` | 45.8.2 | MIT | build | [LICENSE](third_party/electron-45.8.2/LICENSE) |
| `electron-builder` | 26.18.1 | MIT | build | [LICENSE](third_party/electron-builder-26.18.1/LICENSE) |
| `typescript` | 5.9.3 | Apache-2.0 | build | [LICENSE.txt](third_party/typescript-5.9.3/LICENSE.txt), [ThirdPartyNoticeText.txt](third_party/typescript-5.9.3/ThirdPartyNoticeText.txt) |

## 上游组件

- OpenCode：SDK/plugin 来自 [OpenCode v2.6.7](https://github.com/anomalyco/opencode/tree/v2.6.7)。同版相关 OpenCode 模块保留上游的版权和许可。部分可选实现不参与生产构建；不要将整个锁文件理解为实际运行内容。
- Lucide React 的许可内包含 Lucide 与其采用的 Feather 作品的声明，见对应原文。
- **Bun 及原生 worker**：worker 使用 Bun 编译。[固定版本许可](third_party/bun-1.4.2/LICENSE.md) 列出了 Bun 本身及内嵌第三方组件；Bun 的 MIT 许可没有替代 JavaScriptCore/WebKit 等的 LGPL 条款。[Bun 1.4.2 源码](https://github.com/oven-sh/bun/tree/bun-v1.4.2) 与[上游许可/重新链接说明](https://bun.com/docs/project/license) 可供核对。分发独立 worker 时要提供与实发构建匹配的通知、使用到的源代码、补丁和可重新链接所需材料；不要把单个仓库链接视为已满足本次二进制分发的一切要求。
- **Electron、Chromium、Node 和媒体组件**：核对并保留对应官方 Electron 发行包自带的 `LICENSE`、`LICENSES.chromium.html` 及各自要求的署名。Windows 打包工具可能将前者命名为 `LICENSE.electron.txt`。HTML 通知以实际安装包的同版 distribution 为准，不用其他版本的通知替代。[Electron 上游](https://github.com/electron/electron)。
- **安装器**：工程使用 electron-builder；NSIS 本身、压缩模块和可能加入的插件采用各自条款，参看[上游说明](https://nsis.sourceforge.io/Docs/AppendixI.html)。本版构建工具中 NSIS 的原始 [COPYING](third_party/electron-builder-nsis-3.0.4.1/COPYING) 一并保留。不要将完整工具或运行时归入项目 MIT。
- **间接依赖**：直接依赖会拉取传递依赖；完整 npm 依赖树不等于发布文件列表。应保留实际被复制、打包或静态链接的包（包括 Windows 原生库、模板与插件）所要求的 LICENSE、NOTICE、署名和源码说明。若产物包含 `@opentui/core-win32-x64` 及原生组件，应保留其 FFmpeg/LGPL 等对应通知与源代码获取说明。单纯源码发布不包含预构建的 vendor 模块。
- **PDF 与 Office 文字提取**：worker 将固定 PDF.js 6.5.438 的 legacy JS 及 168 个预定义 CMap（原始字节）与 sax 1.8.1 打包、压缩为独立 document-worker.cjs，不代表上游原文件未被构建处理。保留 PDF.js 的原始 [Copyright 2024 Mozilla Foundation 许可头](third_party/pdfjs-dist-6.5.438/LICENSE_MOZILLA_NOTICE)、Apache-2.0 与 Adobe CMap 许可。PDF.js legacy JS 自带 core-js 3.51.0（MIT）、Brotli JavaScript decoder（MIT）和 OpenJPEG、JBIG2/PDFium、QCMS 的 JavaScript glue/modules。即使这些模块并非文字提取的正常路径，仍保留上游原文：[Brotli](third_party/pdfjs-dist-6.5.438/LICENSE_BROTLI)、[OpenJPEG BSD-2-Clause](third_party/pdfjs-dist-6.5.438/LICENSE_OPENJPEG) 及 [PDF.js wrapper](third_party/pdfjs-dist-6.5.438/LICENSE_PDFJS_OPENJPEG)、[JBIG2/PDFium BSD 与 Apache](third_party/pdfjs-dist-6.5.438/LICENSE_JBIG2) 及 [PDF.js wrapper Apache-2.0](third_party/pdfjs-dist-6.5.438/LICENSE_PDFJS_JBIG2)、[QCMS MIT](third_party/pdfjs-dist-6.5.438/LICENSE_QCMS) 及 [PDF.js wrapper MIT](third_party/pdfjs-dist-6.5.438/LICENSE_PDFJS_QCMS)。文字提取 worker 不复制标准字体、独立 WASM、viewer 或可选原生 Canvas。自 0.24.0 起，独立的成果预览采用同一锁定发行物的浏览器 PDF.js、CMap 与原始 standard_fonts；字体原文许可：[Foxit/PDFium](third_party/pdfjs-dist-6.5.438/LICENSE_FOXIT)、[Liberation](third_party/pdfjs-dist-6.5.438/LICENSE_LIBERATION)。这些字体及上游程序不受本客户端 MIT 许可证重新授权。预览按页生成静态像素图，不执行 PDF 内脚本。
- **品牌/服务**：Manbo Forge 品牌不代表第三方项目背书；私有托管的 ManboAPI 服务不随本源码仓库分发。

## 二进制发行检查

1. 从记录的发布提交与锁文件干净构建，列出实际 UI bundle、worker、Electron shell、updater、安装器及压缩插件的依赖，并记录对应版本和来源。
2. 从这些具体版本收集并核对许可证、保留每一条版权与 NOTICE；将最终清单及必要材料随该二进制提供。可在安装页提供易发现的入口。
3. 单独核查 LGPL 组件的对应源码、变更及再链接材料等义务；同时核对所分发的编解码配置。不要用源码仓库本身的 MIT 文本覆盖第三方条件。
4. 发布过程应保留上游签名与来源。源码公开或出现这些许可证并不意味着某一签名机构已批准本项目。

## 可复查的运行依赖许可索引

[包与原文件 SHA-256 索引](third_party/installed-runtime-notices/index.json) 和[通知汇编](third_party/installed-runtime-notices/notices.txt) 汇总 0.18.4 初始发布 Windows x64 锁定安装中从运行依赖可达的 **448 个包版本**，共 211 份按内容去重的文本；包括一些不一定进入最终产物的可选和 peer 依赖。该索引是原发布基线，0.22.2 新增 PDF.js/sax 及 PDF.js 内嵌 JS 组件的许可另见本文件，不将新旧依赖数量混用。40 个原基线包在各自 npm 包根目录未找到相应文本（其中部分 OpenCode 模块共享上游许可）；不能把缺失当成授权。发行端需用实际 bundle 归属清单逐项补对，特别是工作进程的嵌入式运行时、必需的对应源码、最终安装器和图标。

可在干净锁定安装中运行 [离线收集脚本](third_party/rebuild-dependency-notices.py)，把结果输出到一个**新目录**核对。工具不访问网络，不替代合规判断。公开的源代码本身不含这些包的预构建程序。

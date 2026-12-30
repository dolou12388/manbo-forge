# P68.2 local document engine

Entry point: main-process-only `inspectDocumentIsolated({name,bytes},{workerPath,signal})`
from `document-client.mjs`. The caller admits a user-selected byte array or
a verified current-workspace byte snapshot with a valid basename. Only
the bounded text extraction can be used by the current model. No caller-supplied
filesystem path or URL. `workerPath` must be the application's trusted absolute
`document-worker.cjs`, not renderer input. Each request forks a single-use Electron
utility process with empty environment, isolated no-network Chromium session,
ignored stdout/stderr, independent 20-second deadline, 192 MiB V8 old-space bound,
and parent-side 384 MiB RSS sampling every 200 ms. At most two are admitted
concurrently. OS/native allocation and same-user processes are outside the
client's hard isolation guarantees; RSS observation is best-effort, not an OS
sandbox/quota. On cancellation, timeout, invalid result or process exit, the
parent kills the utility and transfers no successful extraction. The parser never
calls a renderer, Gemini/vision/OCR, PDF page renderer, shell, or browser.

## Extraction and limits

- Raw file ≤16 MiB; text extraction ≤65,536 UTF-16 code units, ≤128 KiB UTF-8;
  ≤128 labelled sections, each ≤16,384 code units and ≤32 KiB UTF-8. Main's
  document-turn controller imposes a separate model context budget.
- UTF-8 (optional BOM) or BOM-marked UTF-16 text and common code, markup,
  configuration, JSON, CSV/TSV are interpreted literally. No scripts, formula
  evaluation, file inclusion, configuration loading, or external navigation.
- Real PDF.js text parsing per page; embedded 168 pinned CMap resources support
  common non-Latin encodings offline. No PDF render, OCR, JavaScript actions,
  attachments, system fonts or remote resource fetching. Empty text pages have
  explicit warning; a nonextractable or differently laid-out page is not
  evidence of full content. PDF encrypted with a password is not supported.
- Strict OOXML ZIP envelope: stored/deflate only, single archive, CRC of every
  entry, exact extents/descriptor/size, no unsupported aliases/symlinks,
  ZIP64, encrypted archives, path traversal, macros, ActiveX, OLE, embedded
  executables, external data/workbooks/templates, or DTD/unknown entities.
  ≤2048 ZIP items, ≤48 MiB total expanded, ≤8 MiB per XML, ratio guard for
  large entries. XML is strictly namespace-aware, bounded node/depth and
  parsed without a resolver. Documents use in-package relationships only;
  hyperlinks are not opened. Standard printer-setting binary containers are
  validated for ZIP size and CRC then ignored entirely; no binary decoder.
- DOCX: paragraph/table text and bounded ancillary header/footer/notes text.
  PPTX: slide order from presentation relationships and drawing text.
  XLSX: workbook order, text/shared-string and numeric/cached cell values,
  literal formula text (never recalculated), row/cell labels; no formatting
  or graph extraction. Dates and cached formulas may differ from the live app.
- Legacy DOC/XLS/PPT (97–2003/BIFF8), RTF and ODT/ODS/ODP use bounded,
  read-only subsets without new runtime dependencies or external application
  conversion. See [format capabilities and limitations](document-common-formats.md).
  Unsupported, encrypted, active-content or ambiguous legacy structures fail closed.
- The utility receives no source path or model credentials and writes no source
  bytes into temporary parser files. The host's operation journal may record the
  authorized document path and outcome, but not the raw extracted tool result.
  Source/metadata cleanup and encrypted references remain host responsibilities.

## Windows local references (0.32.0 candidate)

A real file selected in the document/image picker or dropped from Explorer can
also be **referenced**, without importing the original bytes or uploading the
file. Chromium's isolated preload obtains its OS-backed path via
`webUtils.getPathForFile`. JavaScript-created blobs, arbitrary path strings,
directories, links, protected locations, special files and network paths do
not establish that authority.

- **20 attachments per turn in total**, including up to **8 direct images**.
  A direct static PNG/JPEG/WebP is still at most 20 MiB; 16 megapixels,
  the existing 32 MiB inline input budget and 4 MiB image wire budget stay.
  A damaged supported image is rejected, not silently converted to a path.
- Documents within 16 MiB use the existing bounded extractor when the 32 MiB
  inline budget allows. Larger documents (up to **512 MiB** each), files that
  don't fit the remaining inline budget, unknown formats (including SVG, HEIC,
  GIF, unsupported Office variants or BIN) and **known formats rejected by the bounded parser** are
  retained as local references when native selection and identity checks pass.
  A clipboard blob with no local backing cannot use this fallback. Storage
  errors, account changes and failed commits are not retried as references.
- Only the encrypted, scope-bound file identity and path are stored for a
  reference. Sending a reference gives the current principal model its **actual
  absolute path** and metadata, not a copy of the file or access to nearby
  files. Windows file identity, path components, protected roots and version
  are checked on selection and checked again before preview, send or chunk read.
  A moved, replaced or edited file must be selected again. Removing the reference
  never deletes the original file. Native chat history does not replay the
  original injected path or dedicated attachment-tool chunk on later turns.
- The current principal model can call `read_attached_document` on a selected
  UTF-8 text/code/CSV reference by opaque ID or exact verified path, byte offset
  and length (4–8192 bytes). Follow its `nextOffset` for subsequent chunks.
  Its cumulative reply budget is limited to 24 KiB and eight attempts, shared
  with the original document turn's 30,000-character / 90,000-byte ceiling.
  Referenced PDF/Office and unknown binaries are **not automatically parsed**.
  A currently authorized workspace path can be read through the bounded
  read_document tool if the supported format and file size permit it. Attachment
  selection itself never grants shell execution, external file scope or writes.
  SVG and unknown media are neither rendered nor run. Non-UTF-8 selected text
  remains a reference even when its builtin chunk preview cannot decode it.
- Do not confuse these private local-document controls with a model provider's
  own upload limits or an unrestricted disk-access grant.

For offline end-to-end validation, `desktop/verify-large-file-refs.ps1` uses
a real Chromium file picker input, Electron safeStorage, generated sparse
files on D:, an isolated profile and the native SDK with a synthetic model
transport. No production account or paid model request is used.

## Build and test

`bun desktop/attachments/build-document-worker.mjs` bundles exactly one isolated
CJS worker; the locked PDF.js/sax code and CMap assets are embedded. It does not
copy native canvas, font files, wasm, or whole npm dependency directory.
See third-party notices for exact source/license information.

`bun test desktop/attachments/document-parser.test.mjs` tests true PDF/OOXML
fixtures, malformed archive and XML, macro/DTD/CRC/overflow/external resource
rejection and bounded text. `./desktop/attachments/document-verify.ps1`
runs the packed worker in actual Electron in a fresh TEMP fixture, verifies
mixed PDF pages/CJK, the Office formats, cancellation and macro rejection.
Set TEMP and TMP to an isolated D: directory for local testing. No real model
call or published/installed app is involved.

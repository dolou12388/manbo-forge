# Local image attachments

The main process owns the vault, access scope and references. Construct one
`ImageVault({directory, safeStorage})` under the application's private user-data
directory, outside any project workspace. Supply a stable, main-process derived
scope binding the signed-in profile, project and conversation. **Never use a
renderer-supplied path, URL or scope**. Reading requires a live reference from
that scope's persisted draft/message (or the admitted task), not just a matching
hash. Renderer previews are local display data, not model authorization.

- `import(scope, {bytes, mime})`: snapshot a user-selected byte array, preflight
  it and return an opaque metadata reference. No original filename is retained.
- `validateImageTurn(refs)`: synchronous budget/ordering/duplicate validation;
  call on draft edits and again at admission. Available totals: `rawBytes`,
  `wireBytes` and `count`. `wireBytes` estimates the image parts only; reserve
  the remaining request for the native text, tool schemas and context.
- `preview(scope, ref, {full:false})`: load only the encrypted thumbnail; pass
  `full:true` for the normalized full preview. Revoke UI object URLs on release.
- `model(scope, refs)`: revalidates authoritative metadata before creating only
  the current ordered model images. No transport, API keys or remote requests.
- `discard(scope, refs)` and `sweep(scope, liveRefs)`: call only after the
  corresponding metadata has been safely committed and after including **all**
  draft/history/task references. Sweep is scoped, skips unknown content and
  never follows links, recurses into foreign trees, or scans other profiles.

Only static PNG, JPEG and WebP are admitted, up to 20 MiB per original and
16 million pixels. PNG pixel streams are length/filter validated. The codec
gets only pixel-bearing chunks; EXIF orientation is separately applied.
Decoding uses a script-free, nonpersistent, sandboxed Chromium document with
a private protocol interceptor and no network or preload. The disposable
renderer has a 15-second timeout; the bounded PNG inflation preflight has a
separate 10-second limit. Full outputs are normalized PNG/JPEG up to 2048 px
on the long edge and 2 MiB; thumbnails are at most 192 px. If transparent PNG
doesn't fit, the fallback JPEG is composited over white. The per-turn budgets
are 8 images, 32 MiB original bytes, and 4 MiB encoded image parts.

Full pixels and thumbnails are encrypted separately with Electron safeStorage.
A locally protected random HMAC key gives deduplication only within a specific
scope. A pair of encrypted files becomes visible in one rename; a private
identifier/key, raw source metadata, or plaintext model request is never logged.
No third-party decoder is added. Same-user malware and OS-level memory capture
are outside this application's isolation boundary.

Run `bun test desktop/attachments/vault.test.mjs` for logic and failure paths.
`./desktop/attachments/verify-codec.ps1` launches the actual pinned Electron
with a synthetic, isolated profile under TEMP; it tests DPAPI storage, static
PNG/JPEG/WebP and all eight orientations. It does not sign in, run a live
model, or use the installed application's data.

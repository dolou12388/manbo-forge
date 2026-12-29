# Large session archives (local maintenance)

Small profiles keep the existing safeStorage-encrypted JSON sessions.dat. At about 2 million UTF-16 code units a save switches to an encrypted versioned index in the same file plus immutable encrypted pages in sessions.dat.parts/. The previous index is authoritative until the atomic replacement. A durable acknowledgement is only emitted after referenced new files are flushed and the encrypted index is replaced. In-memory state is captured before the async write queue. Normal application startup verifies every referenced page before accepting the store. Missing or invalid data stops startup: it never resurrects an older grant, replays an unknown tool or silently creates fresh state in place of a lost index. This is single-writer local crash resistance, not a guarantee against hardware failure.

**Backup**: close Forge normally (including background jobs). Keep the entire profile together, including sessions.dat, sessions.dat.parts/, Chromium Local State, and existing image/document vaults. A copy of sessions.dat alone is no longer a complete large profile. Back up to owner-controlled storage; opaque filenames do not conceal file counts, sizes, or change times. Do not remove individual files in the parts directory. The same Windows user/machine encryption context is required to read backups.

**Downgrade is explicit**: older clients reject the paged index. Never replace it with a stale pre-migration head or point an old client at the live profile. On the same Windows user and machine, close Forge, make an independent complete profile copy named forge-offline-copy-<unique-id>, and use the checked-out source and its pinned Electron runtime. On NTFS, run:

~~~powershell
.\node_modules\electron\dist\electron.exe .\scripts\export-session-copy.cjs --profile-copy "D:\Backups\forge-offline-copy-001" --out "D:\Backups\sessions-legacy-001.dat"
~~~

The destination must be a new file outside that profile copy. The helper reads the latest valid commit, re-encrypts its unmodified logical JSON and checks that decryption round-trips before publishing an encrypted file without replacing an existing one. The offline copy may acquire Chromium bookkeeping; the original must remain untouched. Restore and verify the result as sessions.dat with the matching vaults in a **separate test profile** first. This converts the storage container only: it does not downgrade newer feature schemas, reconfirm stale permissions, guarantee external effects, or authorize pending work. Never replay previously executed or uncertain tools.

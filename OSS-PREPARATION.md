# Source baseline: Manbo Forge 0.18.3

> Historical record for the initial 0.18.3 source release. Current preview release and update status: [0.18.4 release](RELEASE-0.18.4.md).

This is a new snapshot of the Windows desktop client, not a repository-history export. ManboAPI server implementation, production deployments, operational records and credentials are outside this repository. Open-source client code does not give access to the hosted service or make model usage free.

## What changed for the source snapshot

- Kept the native SDK worker, encrypted session recovery, approvals, browser isolation, collaboration and citations. The stable Windows application ID and legacy executable name are unchanged.
- Pinned direct package versions to the lockfile; the Windows workflow pins the Node and Bun distributions, the Electron archive and the checkout action. The source includes the code, inputs and steps to rebuild the app; timestamped outputs are not asserted to be bit-for-bit identical to historical downloads.
- Packaging requires a fresh, explicitly named output directory; it does not overwrite an installed copy. Production installer inputs are enumerated instead of copying a developer's working directory. Nothing in the workflow uploads release assets or enables an update feed.
- Replaced checked-in synthetic TLS material with a short-lived certificate generated only for loopback fixtures. It is not installed as a trusted certificate. Test fixtures run under separate temporary profiles.
- MIT applies to our client source. [Third-party notices](THIRD-PARTY-NOTICES.md) and the [signing policy](SIGNING.md) are separate. Redistributing binaries requires a component-specific review, including applicable source/relinking obligations; this snapshot does not certify historical binary compliance.

## Local verification

A fresh Windows x64 test checkout installed dependencies from the official npm registry with the frozen lock. No production account or paid model was used.

| Check | Result |
|---|---|
| Unit and integration tests | 227 passed across 38 client test files, 0 failed |
| TypeScript and development build | Passed; SDK worker, main process and renderer built |
| Pinned Electron runtime | Official archived Windows x64 distribution SHA-256 checked; version confirmed |
| Native SDK/Electron scenarios | Seed, title and manual rename, research and model coordination, peer collaboration and restart passed using synthetic data |
| Browser | Permission grant/deny persistence, loopback proxy TLS, Chromium read-only homepage rules passed |
| Unsigned Windows x64 installer | Built locally without installation or publishing; manifest, blockmap, stable identity, disabled updates and packaged license files checked |
| Dependency notices | Regenerated the local inventory after the frozen install: 448 package versions, 211 distinct notices; the generated inventory and text matched the included copies |

File symlink creation was unavailable for one Windows-specific test branch; junction/hardlink coverage ran. A clean build does not constitute a real-account or hosted-service acceptance test. See [README.md](README.md) for commands. The checked-in workflow will run on GitHub independently; local tests are not a claim that a hosted run has already passed.

# Storage soak (Windows; developer fixture only)

Run from the checkout with the pinned Bun/Electron already installed. The launcher archives the named **local** commit under a fresh D:\Manbo-Test-Archive\soak-<id> and replaces only that disposable copy's P69 development test runner. The candidate product entry, timers, native worker, safeStorage, and renderer aren't patched. Actual Electron safeStorage is exercised without touching an installed application. The real SDK uses its built-in synthetic transport. Image service, workspace, chats, keys and attachments are fixtures. No real provider call, existing account, or personal chat is required.

    .\desktop\verify-storage-soak.ps1 -Commit <local-sha> -Mode smoke -Background
    .\desktop\verify-storage-soak.ps1 -Commit <candidate-sha> -Mode full -Background

Smoke exercises a complete workload cycle and encrypted cold reopen; it intentionally skips waiting for the real idle timer and cannot certify long-run stability. Full mode exercises at least four hours in the **same main/renderer process**, then a separate cold reopen. Keep the PC on and awake. The harness does not change power settings or prevent sleep. A sample gap above 90 seconds, excessive process memory, low free RAM/disk, corrupt or missing state, or failed assertion invalidates the run. To stop the fixture, create an empty file named STOP in its printed run directory. Never terminate unrelated Electron or agent.exe processes.

Every cycle switches between two workspaces, scrolls long UI history, runs two concurrent SDK streams, imports/previews a PNG plus a PDF or Office document, starts one background image generation via the real approval UI (intercepted request, zero charge), waits for the production three-minute worker retirement, and verifies the same native session resumes. Every fourth cycle holds that simulated image request across idle retirement and requires exactly one completion/summary. The workload grows its real SDK histories organically; the 2,600 initial UI rows are seeded synthetic visible records, not claimed as real past SDK turns. No forced garbage collection. It's one repeatable workload, not a proof that every machine/workload is leak-free.

Inspect progress.json, events.ndjson, samples.ndjson (Electron private memory, CPU, loop intervals), workers.ndjson (isolated worker private/working-set and cumulative CPU seconds). metrics.json compares post-retirement main+renderer private-memory medians, discarding first idle sample and comparing early vs late quartiles; reject if difference >96 MiB or slope >32 MiB/hour. These are practical regression gates, not leak proofs. Full mode requires at least 20 real worker reaps, 15 comparable idle samples, verified incremental archive and at least four elapsed hours on monotonic and wall clocks. A separate fresh process verifies per-session counts, native IDs, latest message and background artifacts; trust a **full** run only if result.json says passed with reopen.json present. Keep original logs on a failure.

A deliberate development-only escape hatch, -WorktreeSmoke, uses an uncommitted driver with a frozen product commit for debugging the fixture. The receipt records this and hashes the driver; full mode refuses the flag. After the real renderer admits a user row, its asynchronous send/save can still hold the normal host action lock. The fixture retries only an exact pre-mutation selection lock refusal, at most 15 seconds, verifies that active ID did not change, and counts those waits. It does not retry/replay any submitted user input or ignore any other error. Concurrent SDK task admission is still explicitly asserted.

## Background-summary settlement probe

The visible stop control and actual send control deliberately share #send.
A synthetic host record can say delivered while its durable save and
published renderer state are still settling; inspect the committed task
state and real ArrowUp/Square affordance rather than treating every enabled
#send element as a send button. Capture the old race window in
summary-precommit-probe and each actual send/stopTask IPC outcome in
action-result (invoking the existing Electron handler unchanged). Verify
draft and session scope in the same renderer event loop turn as the one
click. Never click stop as a substitute for send; never replay a send.

With -Mode smoke, -IdleProbe holds the image fixture across a production
180-second worker reap and checks successful native resume. -SmokeCycles
1..5 runs a bounded number of workload cycles; when combined with
-IdleProbe, cycles 1 and 5 exercise the real timer while others omit the
idle wait. Neither option constitutes a four-hour acceptance. Full mode
requires the frozen driver and cannot use the development-only options.

## Evidence: summary race reproduction, 2026-12-28

Original retained run soak-ed2799f1294c4b39801a202612281523 ended cycle 5
at the resume "user record timed out" gate after approximately 18 minutes;
it did not log click role or IPC outcome, so the exact historical click
cannot be proven.

A separate single-cycle real idle probe
soak-465cc70cb42d4fd5bb12bb059bd185fa (product source ed2799f, isolated
runner overlay) actually observed raw delivered while the task was still
present and the enabled #send carried Square/stop (title and aria-label
"停止当前回复"), with no ArrowUp. That is a real, intended pre-commit
window; the previous fixture incorrectly regarded this control as send.
The probe did not click stop. After committed summary settlement, the
real send action returned success exactly once and the native reply
resumed. Five synthetic conversations reopened with matching UI/native
digests, and there were zero unexpected sends. Worker retirement
180.215 s; workload 197.617 s; one intercepted image POST/summary,
2 concurrent workers, 7 UI sends, 2 imports/previews. This validates
the diagnostic case, not four-hour stability. Preserve both run receipts.

A subsequent five-cycle short regression, soak-e21a71b688844818b8d4149d30abba95,
also passed in 82.332 seconds without substituting for real idle timing:
27 successful UI-send IPCs with exactly one user row each, zero stopTask,
5 double-worker overlaps, 10 imports/previews, 5 synthetic image POSTs
and summaries, and five conversations cold reopened. All five summary
completions observed the raw/committed race window; the updated tester
never clicked the stop control. Both test archives are independent of
production and do not prove four-hour memory stability.

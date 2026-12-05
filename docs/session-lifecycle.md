# Restarting a managed session

An idle label on the phone is not permission to restart a worker. A turn can look finished before its tool receipts or SDK checkpoint arrive. Restart-safe also does not mean SDK-resumable: never replay a tool whose outcome is unknown.

## Resume on the Mac

Resume the saved session in Pi. If the host refuses handoff, wait for the pending command, dialog or checkpoint to settle, then `/reload` or resume again. A terminal owner cannot be displaced.

## Worker-only updates

From the updated installed checkout, run `node scripts/restart-and-resume.mjs --workers` for extension-only changes. Saved-session resume must be enabled. Busy workers can remain on the old version; check the restart log for the outstanding sessions.

## Safe restart path

For host code, run `node scripts/restart-and-resume.mjs`. Its immediate response means **queued**, not restarted. Check `~/.pi/remote/restart.log` and host status separately. Do not wait inside the turn that is keeping the host busy. Do not force-stop the host to clear a timeout. For a one-time upgrade of a pre-lifecycle host, select the intended Node executable explicitly.

## Verification

The [lifecycle reducer](../src/session-lifecycle.mjs) and [RPC adapter](../src/live-session.mjs) implement readiness. `npm run test:lifecycle` exercises safe restart against a deterministic Pi/SDK peer. The [worker-update browser check](../test/browser/worker-update.spec.mjs) and [real Pi handoff check](../test/terminal-handoff-e2e.mjs) exercise the two update paths. None proves live SDK inference or physical Safari behavior.

# Delivery

Opentunnel is the default access path: the phone connects directly to the local Pi Remote host through the tunnel. Render is an optional relay, not the default delivery path.

The local host may run from the installed checkout at `~/.pi/agent/git/github.com/peterlimg/pi-remote`, not this workspace. After pushing, check that checkout for unrelated changes, fast-forward it when safe, and verify the assets served through opentunnel match the changed files. A workspace commit alone does not update the phone. Static web assets are read from disk, so web-only changes do not need a host restart.

After each completed fix or change, run only the tests and checks covering the affected behavior locally, commit the work, and push to `main`. Leave the full test suite to GitHub CI; do not run it locally for every fix or as a routine final validation pass. Documentation-only changes need no tests. Do not stop at local-only changes unless explicitly requested.

Do not wait for CI or Render after pushing. Report the push and local validation, and leave CI and deployment running in the background. Do not claim deployment is live unless confirmed. If host-side code changed, restart the local Pi Remote host when safe and verify it reconnects. Report any known deployment blocker rather than claiming success.

Keep unrelated work out of the commit unless explicitly authorized.

For generated-video delivery to the phone, follow `docs/generated-videos.md`. A Markdown link to a local file is not a download.

## Native iPhone client

The iPhone client lives in this repo at `ios/PiRemote/`. `PiRemote.swift` hosts the shared web UI in a `WKWebView` and handles native haptics. Keep chat UI and pull gesture logic in `web/` so Safari and the app share them.

Web-only changes need no app rebuild. For native changes, rebuild `ios/PiRemote/PiRemote.xcodeproj` and install the updated app on the phone. See [the iPhone client README](ios/PiRemote/README.md) for signing, pairing, and simulator checks. Check physical haptics on an iPhone.

## Operational commands

Reuse existing project scripts and commands. Do not create temporary wrappers just to bundle execution and verification. For host restarts, use `scripts/restart-and-resume.mjs`, detach it when needed to survive the restart, and check status separately. Write a new script only for a genuine missing capability.

## Architecture boundaries

Keep module dependencies one-way from leaves up to composition: `src/shared.mjs` and `web/protocol.js` -> `src/catalog.mjs` and `src/history-worker.mjs` -> `src/rpc.mjs` and `src/live-session.mjs` -> `src/service.mjs` -> plugins (`src/coordinator.mjs`, `src/assistant.mjs`) -> `src/client-channel.mjs` -> `src/host.mjs`.

- `src/service.mjs` owns session registry, lifecycle, and the command journal only. Never import `coordinator.mjs`, `assistant.mjs`, or feature controllers into `service.mjs`, and never mutate undeclared properties onto `service` after construction. Wire plugins with `service.use(...)` and inject collaborators in `src/host.mjs`.
- Keep leaf layers free of feature policy. `web/protocol.js`, `src/history-worker.mjs`, and `src/rpc.mjs` must not embed Coordinator or Assistant rules, recovery forensics, or hardcoded feature environment variable names.
- Keep the standalone relay runtime isolated. `src/relay-server.mjs` must not import `src/client-channel.mjs`, media, voice, or E2E modules.
- Keep `src/http.mjs` limited to shipped phone-app assets. Register prototype or study pages in `test/prototype-assets.mjs` and pass them via `startHost({ extraAssets })` in test/dev servers only.
- Avoid process-global mutable state and test-only exports in `src/`. Scope caches and pools (`SessionCatalog`, `VoicePool`) to host or service instances, pass test doubles through constructor or function options, and keep test helpers in `test/`.
- Keep Pi extensions single-role (`extension/session-coordinator.mjs`, `extension/worker.mjs`, `extension/assistant.mjs`) and inject their paths from `src/host.mjs` rather than hardcoding `../extension/` inside feature modules.
- Put shared backend primitives (atomic writes, path containment, session ID checks, `publicError`, wire prefixes) in `src/shared.mjs` rather than duplicating them across modules.
- Extract independent browser UI subsystems into `web/*.js` modules registered in `src/http.mjs` instead of adding new globals to `web/app.js`.

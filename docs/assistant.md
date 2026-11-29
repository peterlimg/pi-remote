# Miso, the session assistant

Tap the cat beside search on the session list. The first tap creates Miso, one host-owned Pi conversation in a private `assistant` folder under the Pi Remote directory. Later taps reopen it. Miso does not appear in the session list.

## What Miso does

The host watches every independent session: not workers, helper runs or Miso itself. It records an event for a new dialog or a new completed assistant reply. Stable dialog/reply fingerprints are saved in `assistant.json` (mode 0600), so unchanged state and restart do not create another event. New events are batched for 30 seconds.

Before starting Miso, and again after awaited startup, plain host code checks that pending events still match the source session's current state. It skips viewed conversations, answered questions, superseded replies, disconnected sources and duplicate notifications. An empty batch never reaches Pi. No model is used to decide whether there is something to summarize.

A qualifying batch carries bounded snapshots of at most 20 changed sessions, including the question/options or last reply. Miso summarizes those directly instead of calling overview to rediscover them; it can still use read if it needs more context. If the summary fails, the phone shows the session updates without asking you to retry the check-in. Direct user questions to Miso are unaffected.

Miso has one tool, `sessions`:

- `overview`: every session's title, project, status, open question with options, and last reply preview.
- `read`: one session's last eight messages, each clipped to 2,000 characters.
- `draft`: prepare a message of at most 4,000 characters for one independent session, or revise an unsent draft. It cannot approve or send it. Overview also includes the latest 20 draft summaries.

It cannot answer questions, message or stop sessions, read files or run commands. It runs with `--no-extensions --no-mcp --no-skills --no-context-files` and only the `sessions` tool active. The host explicitly loads its assistant extension and, when installed, `pi-usage` to honor the user's Codex Fast setting. Session text is treated as data. The sessions API accepts only Miso's own token and rejects browser origins.

The first empty conversation greets you with a live-session count.

Check-ins appear as session threads. Each watched session has one row: its icon, title, state (Needs you, Draft ready, Working, Answered or Done) and one line of host facts. The line is the question's title or the first paragraph of the session's reply, taken from the event snapshot rather than from Miso's text. A new update moves the row to its latest check-in, and earlier updates fold inside it. The latest check-in shows Miso's reply as its lead; older check-ins shrink to a time and one line that you can open. A session with a live question or an active draft sits at the bottom, with the card inside its row. The wake prompt asks Miso for one or two sentences, covering what needs you and any advice across sessions, instead of restating each session. Rows come from event messages in Miso's transcript, so compaction removes the rows for summarized check-ins, and a payload shortened for mobile shows only the lead.

Question cards contain the original session's title, question and options, not model-generated actions. Tap the session title to inspect its context, or answer directly in Miso. Confirmation dialogs require an explicit Allow or Deny; text and editor dialogs keep your draft while Miso updates.

Answers use the same authenticated phone channel and command journal as the original session. The host accepts only the current dialog id and valid options. A question answered elsewhere disappears from Miso; stale clicks cannot answer its replacement. Miso's own token can inspect sessions and prepare drafts, but cannot answer or approve anything. Question cards never send a new prompt or resume a saved session.

Session-change notifications and session reads have short activity labels. Expand them to inspect the original details.

## Question notifications

In Miso's **⋯** menu, tap **Turn on question notifications**. The item appears only where Web Push is available; on iPhone that is after adding Pi Remote to the Home Screen and opening it from there (iOS 16.4+). The phone registers `/sw.js` and subscribes with the host's VAPID key.

The host itself sends notifications, not Miso, so they cost no model tokens. When an independent session opens a new question and no phone is viewing that session, the host sends one Web Push to each subscribed device. The persisted question watermark makes this at most once per question, including across restarts. A failed push is logged and never retried. Tapping the notification opens that session, where the question waits. Finished turns do not notify.

Payloads contain the session title, the question's first line and the session id. They are encrypted end to end for the device (RFC 8291 aes128gcm) and signed with VAPID (RFC 8292), using only `node:crypto`. Apple's or Google's push service sees the endpoint, timing and size, not the text. The host keeps its key pair and up to five subscriptions in `push.json` (mode 0600). It accepts only HTTPS endpoints on the Apple, Google, Mozilla and Windows push services, and drops a subscription when the service answers 404 or 410. Subscribing requires an authenticated phone connection; **Turn off** unsubscribes. If `push.json` is damaged, notifications are disabled and the host keeps running. Delete the file to create a new key; devices then show the toggle as off and must enable it again.

Notifications require Miso to exist, because they use its session watcher.

## Approved message drafts

Ask Miso to prepare an instruction for a session. A draft card shows the recipient and exact text. You can edit and save it, discard it, or tap Send. Saving is not approval. If another revision arrives while you type, the card preserves your unsaved text for copying. Any change increments the revision, and approval of an older revision is rejected. The recipient cannot change within a draft.

Send is available only for idle, unblocked, host-owned Pi processes. Busy, waiting, terminal-bridge and offline sessions are left alone. No automatic resume or delayed approval queue is used. If work races with dispatch, the RPC uses follow-up delivery, never steering.

The host saves the approved revision and `delivering` intent before dispatch, then uses the command journal with the draft's stable ID. Repeated taps and requests cannot resend it. The states are `drafted → delivering → delivered/uncertain`, or `drafted → cancelled`. Discard wins only before dispatch begins; it cannot recall a sent instruction. `delivered` means accepted input, not successful work. An interrupted or failed acknowledgement becomes `uncertain` and has no retry button.

A completed session reply is captured only after a single new user message matches the approved text. Other interleaved input, a missing final reply, or a host restart leaves an inspection note rather than guessing. Feedback is bounded to 4,000 characters and survives restart once captured. The check-in shows only drafts that still involve you: under review, sending, uncertain, or sent and awaiting a reply. Answered and discarded drafts leave it; the ledger keeps them. Inspect the source session for the full history. Reply matching is conservative transcript correlation, not proof of external side effects.

The ledger retains up to 200 drafts and receipts without reusing IDs, with at most 20 pending drafts. Archival is not implemented. Atomic file replacement protects process-restart ordering, not sudden power loss or storage corruption.

## Context compaction

Every check-in carries its own session snapshots, so Miso needs only a short tail of its own history. Without that, each check-in resends Miso's whole conversation. After a long gap the provider cache has expired, and that resend is paid at full price. Keeping the cache warm would cost more than these misses: GPT-6.1 Sol caches for at most 30 minutes, and check-ins are often hours apart.

After a successful Miso reply, the host checks its context size once. Failed replies do not trigger compaction. Above 30k tokens it sends Pi's `compact` command with instructions to keep the user's standing instructions, unresolved requests and draft IDs, and to drop status narration. Miso starts with `--approve` so that Pi reads the host-written `.pi/settings.json` in its private folder (`compaction.keepRecentTokens: 4000`). Extensions, skills, prompt templates and context files remain disabled. Check-ins wait while compaction runs. Compaction prompts are not cached, so each one costs about one cold read of the summarized span. A failed compaction is logged, and Miso continues with its full context.

## Delivery and restart

| Ledger state | Meaning |
| --- | --- |
| `pending` | Saved, not yet sent to Miso. Survives restart. |
| `sending` | Marked and saved before dispatch. |
| `sent` | Miso accepted it. |
| `unknown` | Dispatch failed or the host stopped mid-send. Never resent. |
| `skipped` | Already viewed, no longer current, or superseded. Does not wake Miso. |

The phone reports its visible conversation on navigation, visibility changes and its existing 20-second heartbeat. Presence is scoped per authenticated socket, cleared on disconnect, and expires after 45 seconds if a suspended phone cannot report leaving. Any foreground viewer suppresses that source's automatic check-in; ordinary live conversation patches and question cards still arrive. Presence is not a read receipt and cannot prove the user read every word.

Transitions while the host is down are not recorded. A question still waiting after restart is recorded unless its saved fingerprint was already observed. Legacy pending events without a stable fingerprint are skipped rather than waking Miso with unverifiable old state. Miso needs a native Pi model; a default model provided only by an extension will not start.

## Verification

```sh
npm run verify:assistant   # TLC: all invariants hold, and each host guard's removal breaks its invariant
npm run test:assistant     # phone browser, real host and Pi processes; only model replies are scripted
```

Set `PI_REMOTE_ASSISTANT_RECORD=1` when running `npm run test:assistant` to retain a phone-sized `miso-proof.webm` and `clips.json` chapter times alongside the trace. The recording uses the same real host and Pi processes, with deterministic model replies. Chapter holds are added only when recording. Recorded runs keep the viewport phone-sized; normal runs also capture desktop layout.

`verification/assistant/WakeFlow.tla` separately checks freshness after awaited startup, foreground suppression and observed-fact deduplication across restart. Its negative controls remove the dispatch guard and observation watermark. It abstracts presence expiry as leaving the conversation; it does not prove browser visibility or heartbeat timing.

`verification/assistant/AssistantFlow.tla` models the event ledger, wakes, answers and restarts. Its draft-and-send flow checks `NoUnapprovedSend`, `AtMostOnceDelivery` and `CancelWins`. `Assistant.draftAction` combines the TLA+ `Approve` and `SendBegin` actions in one synchronous prefix before awaited dispatch; draft edits and approvals compare revisions, and restart fences `delivering` as `uncertain`. The E2E proves zero Miso model calls for a viewed completion and one response for a normal snapshot check-in, plus first-open state, live question cards and reload, select/confirmation/text/editor answers, retained drafts and focus, cross-client removal, stale-answer and invalid-option rejection, access control, one delivery per question and finished turn, a refused injected `bash` call, and restart behavior for interrupted and pending events. Screenshots cover phone light/dark and desktop layouts; a browser trace records the actions. The compaction E2E grows Miso past 30k tokens with ordinary-sized turns. It proves one compaction after a settled turn, a kept tail far below Pi's 20k default, and a working check-in afterwards. A control run with a 20k tail fails that check. Push checks match the RFC 8291 Appendix A vector byte for byte (`src/push.mjs` `encrypt`). The E2E decrypts real host pushes with an independent receiver implementation and verifies the VAPID signature and audience. It proves one push per off-screen question, none for a viewed question, removal of a 410 subscription and rejection of non-push endpoints. It also delivers a push to the real service worker through Chrome DevTools and opens a session from the notification link. Apple's push service, iOS permission prompts and the tap handler's focus-existing-window path are not exercised. Draft checks cover the real `sessions` tool, editing, stale approval, cancelled/busy targets, duplicate sends and returned feedback. `test/assistant-delivery-e2e.mjs` controls only the Pi RPC boundary to delay/fail acknowledgement, kills the real host mid-send, and checks restart without replay, interleaved-input feedback rejection, and a single snapshot delivery after filtering duplicate/stale pending events. The bounded model does not prove feedback correlation, model judgment, arbitrary external effects, storage power-loss durability or a physical iPhone.

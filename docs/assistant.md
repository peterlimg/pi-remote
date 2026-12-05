# Miso, the session assistant

Where enabled, open the cat beside session search. Miso is a host-owned conversation that collects questions and finished replies from independent sessions. Viewed conversations do not need a check-in. Open the session title for context; answer a question using its original options. Miso cannot run shell commands, approve messages or answer on your behalf.

## Question notifications

Under **⋯**, choose **Turn on question notifications**. On iPhone, add Pi Remote to the Home Screen and open it there. Notifications include the session title and first line of the question; consider who can see your lock screen. Miso must exist for the watcher to run. The host sends notifications without a model request.

## Approved message drafts

Review the recipient and exact text. Saving an edit is not approval. Send is available only for an idle, unblocked host-owned session. If another client edited the draft, review the new revision. If delivery is uncertain after a restart, inspect the recipient rather than sending the draft again. Miso cannot establish whether an arbitrary external effect completed.

## Delivery and restart

Miso needs a native Pi model. The host cannot record transitions while it is down; a question still waiting can be detected after restart. Pending events, drafts and receipts are local data. Atomic replacement is not a guarantee against power loss.

## Verification

Run `npm run verify:assistant` for the bounded models and guard-removal controls. `npm run test:assistant` covers the phone flow, drafts, presence, encrypted push payloads and host restarts. Set `PI_REMOTE_ASSISTANT_RECORD=1` to retain a phone recording. The checks use deterministic model replies; they do not operate Apple's push service, iOS permissions or a physical phone.

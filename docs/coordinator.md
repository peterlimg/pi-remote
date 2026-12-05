# Workers in ordinary sessions

Give the task to the current conversation. The assistant may delegate independent investigations or coding changes; say **no workers** to keep the work inline. Extra workers use model capacity. They inherit a supported parent model unless you authorize another. Native workers require Pi 1.4+; SDK workers also require `pi-claude-sdk` 0.1.1+ in the parent.

## Use workers

Open **Workers** above the composer to inspect a read-only log. Give answers, follow-ups and Stop to the parent and identify the intended worker. Stopping the parent response does not stop its workers. Returned work is not yet accepted or integrated.

## Coding assignments

A worktree starts from committed HEAD; workers cannot see the parent's unsaved or uncommitted edits. Inspect the complete diff before integrating its reviewed revision. A conflict leaves the parent files and index alone; resolve it in the parent. Integration does not commit, push or delete the worktree.

## Worker permissions

Investigations are read-only. Coding shells run with the local user's privileges: worktrees are not an OS sandbox. Do not delegate access to secrets, approval dialogs, deployment or publication. An ordinary terminal resume of a worker session does not retain the host's tool restrictions.

## Ownership and recovery

`coordinator-tasks/<main-session-id>.json` belongs to its parent conversation. Do not restore the historical `.migrated` backup over newer task files. If a task says **Needs inspection**, inspect its history and worktree before requesting recovery. Never repeat a command or apply a patch merely because its acknowledgement was lost. Queued instructions have not necessarily executed; a notification receipt does not establish that anyone has read it.

## Verification

| Question | Executable check |
| --- | --- |
| Are permissions, scoped replies, Stop and reviewed worktree integration enforced? | `npm run test:coordinator` |
| What happens to unfinished work across a crash? | `npm run test:coordinator-recovery` |
| Do the model and real-host replays reject each disabled guard? | `npm run verify:coordinator -- --self-test` |
| Does the SDK worker retain its tool and checkpoint boundaries? | `npm run test:coordinator-sdk` |

SDK replay is the default. `PI_COORDINATOR_SDK_LIVE=1` opts into real model calls. These checks don't establish model judgment, physical iPhone behavior or exactly-once execution of arbitrary shell effects.

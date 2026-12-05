# Which instructions helped with a preview route?

The minimal root won the registered quality rule. It did **not** use the least context. The full and domain roots named `test/prototype-assets.mjs`; without that pointer, solvers searched the tree and read more code. No solver opened a skill.

| Condition | Three scores / 10 | Median tool calls | Injected bytes¹ | Median injected + returned bytes² |
| --- | --- | ---: | ---: | ---: |
| A: full root, four advertised skills, all references available | 10, 10, 10 | 3 | 5,769 | 10,751 |
| B: architecture root, five domain references available | 10, 10, 10 | 3 | 2,147 | 7,129 |
| C: minimal root, no skills or extra Markdown | 10, 10, 10 | 10 | 480 | 37,381 |

¹ Registered solver preamble + condition text, not all Markdown on disk. ² UTF-8 bytes of that prompt and successful tool responses, counted once when added. Not billed tokens, cumulative requests, model reasoning or latency. Every C patch also added a browser regression check. No A or B patch did. Those extra tests were not a grading criterion and were not run. No recurring functional failure was observed.

## Experiment

[Protocol](protocol.json) committed at `ad74fa4` before any solver run. The new task was a short URL for an existing design study, an instance of the repo's repeated preview-route work. Eight points came from loopback HTTP responses from each candidate's actual static handler and asset map, including body hashes against the original, old bookmarks, query strings, CSS/JS, production isolation, method rejection and unknown paths. Two came from a separate model judging mechanism reuse and scope. The app ships these files from disk, not from a bundler. The experiment did not add the alias to the product.

Nine fresh GPT-6.2 Sol processes, three per condition in counterbalanced order, started in clean standalone clones. A's tree matches the baseline exactly. All three trees have identical non-treatment blobs and modes. [Snapshot objects](snapshots.pack) retain the three signed commits and their differences from baseline; `verify.py` checks them without writing to the checkout's object database. The solver could list, read and edit tracked text, but had no shell, Git tool, internet tool or other trial's filesystem. Shared product code and test filenames remained discoverable, intentionally. One C solver listed the whole C tree; two read the package manifest, which names the skills **directory**, not the removed skill policy.

The judge got a shuffled, identifier-free patch plus HTTP response status, type and byte digest. No solver notes, rubric outcomes, branch, commit, task ID, condition label or transcript went to the judge. All nine fresh Haiku 5.5 contexts used Claude CLI safe mode, no tools and no persisted session. Pi's Anthropic transport failed to refresh its credential before issuing a grade; the Claude CLI used the same registered judge model and effort. No scored solver or judgment was replaced.

**Exposure audit:** all 70 baseline Markdown files other than `AGENTS.md` had zero successful opens across the nine runs. A advertised the four skill paths/descriptions; their bodies were not injected. Only C trial 93386 reopened `AGENTS.md`. [Tool evidence](evidence.json.gz) contains every solver tool call/argument, result hash, original anonymous grading packet and judge verdict. `verify.py` reconstructs every returned byte from the baseline and checks the hashes against the recorded tool completions. [Prompt capture](prompt-audit.json) is a separate unscored replay per condition: the outbound payload contained exactly the registered text plus cwd, three tools, and the task. It is not a recording of the nine original wire requests. An initial post-grading capture failed before saving a payload and allowed an extra unscored model turn; no result from it entered the scorecard.

Neither larger bundle beat the smaller median by two. The ceiling and `n=3` matter: this is evidence about one editing task with restricted tools, not proof of equal model performance or of any individual file's global value. The fuller text helped navigation, not scored correctness. The fixed rule does not award points for tool-call savings.

## What changed

| Baseline guidance | Disposition / executable owner |
| --- | --- |
| Always-on delivery and architecture instructions | `AGENTS.md` is the exact 374-byte C root, down from 4,428 bytes. Trust, physical-device judgment and the delivery destination remain. |
| Import order, service/feature boundary, relay isolation, test-only imports, feature env names, extension paths, preview separation | [CI boundary check](../../scripts/check-boundaries.mjs). Three disposable negative controls rejected an upward re-export, an indirect dynamic relay-to-voice import and a shipped preview URL. This checks literal imports and known boundaries, not arbitrary computed imports or the semantic quality of a module. |
| Three development skills, their feature maps and discovery aliases | Removed 105,217 Markdown bytes. `npm run verify:mobile`, the Playwright specs, `test:coordinator`, `test:coordinator-recovery`, and `verify:coordinator -- --self-test` are the executable owners. Kept the actual mobile proof; no manual launch/cleanup recipe is needed to run it. |
| Runtime `coordinate-work` skill | Reduced 3,605 to 692 bytes. It is a shipped Pi package interface: `test:coordinator` checks advertisement to parents, actual read and exclusion from restricted workers. That E2E uses a scripted provider; it does **not** prove the remaining wording improves model decisions. |
| Video staging, filename, permissions, marker formatting | [Attachment command](../../scripts/attach-videos.mjs) and [encrypted delivery E2E](../../test/generated-videos.test.mjs), including failure cleanup. Redaction still needs judgment. |
| Assistant, lifecycle, worker, dictation, provider-parity and UI specifications | Removed implementation/verification recitals. Contracts live in the lifecycle reducer, coordinator/assistant models and E2Es, worker-sheet and prototype browser checks, and provider-parity runner. The credential-free voice E2E now runs in CI. Device checks, approval boundaries and paid-provider limitations stay in human references. |
| Research, article sources, deployment runbooks, licenses and user guides | Not injected. An unopened historical result or published article is not a failed instruction. No deletion based solely on non-use here. |

Across the original 71 Markdown paths, 643,342 bytes became 461,695 (181,647 removed, excluding this experiment's evidence). The deleted development skills no longer appear as selectable `/skill:` commands. No phone UI or host runtime code changed.

## Inventory and reproduction

[Inventory](inventory.tsv) gives each baseline document, skill, alias and documentation asset its Git blob, byte size and role. No `.cursor/rules` or `.cursorrules` existed. Global instructions, nested untracked worktrees and two untracked drafts (`docs/tasks/smooth-phone-login.md`, 2,434 bytes; `docs/research/claude-agent-sdk-writing-handoff.md`, 36,877 bytes) were not part of any clean commit and were left alone.

[6,891 claim labels](claims.tsv.gz) locate prose fragments by baseline path, line and fragment. `R` describes existing code/commands, `M` is mechanically checkable, `J` needs human or operational judgment, and `X` is not an agent rule (e.g. an external observation, citation or table label). Mixed fragments can have multiple labels. Headings, fenced code and blank separators are not prose claims. Labels are model-assisted triage, with editorial corrections for the root; they are not certificates that every sentence agrees with today's implementation. The table above names the checks actually relied on for removal. Historical SDK findings, OS behavior and product taste cannot be established by a local lint.

From the repo root:

```sh
python3 experiments/instruction-ablation/inventory.py --show-claims AGENTS.md
python3 experiments/instruction-ablation/verify.py
```

A new paid trial needs Pi, Claude CLI, working model logins and Git signing. Run `run.py NEW_PRIVATE_DIRECTORY`; inspect the nine candidate patches **before** `grade.py NEW_PRIVATE_DIRECTORY`, which executes candidate JavaScript. Keep raw trial directories private. The compressed evidence here contains no credentials, solver reasoning, local drafts or personal session transcripts.

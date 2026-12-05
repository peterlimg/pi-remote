# Shared provider E2E contract

`npm run test:provider-parity` makes **paid requests with your configured accounts**. It uses real Pi, personal extensions and skills, the [standalone SDK provider](sdk-package-installation.md), pi-subagents and Playwright. Install the Chromium and WebKit engines first. Do not run it as a credential-free CI check.

## What runs

The [executable scenarios](../test/provider-parity.mjs) define the contract. Set `PI_PARITY_MODELS` to a comma-separated model list or `PI_PARITY_CASES` to select cases. Keep dependent file, memory, reload and restart cases together. Filtered cases are skipped, not passed.

```sh
PI_PARITY_CASES=foreground-standard-worker,recorded-identities-and-usage npm run test:provider-parity
```

## Isolation and permissions

Projects, sessions and effects belong to the fixture. The model environment is intentionally personal: normal settings, instructions and tools are part of the comparison. `--approve` trusts the fixture project, not permission dialogs. Keep the printed evidence directory private: transcripts and browser traces can include personal instructions and tool payloads. Publish only reviewed, redacted results.

## Open gaps

See the [gap tracker](provider-gaps.md) and [recorded results](../experiments/claude-sdk-provider/verification-parity.json). Replay does not establish live provider parity; mobile WebKit is not a physical iPhone. A passing parent journey does not establish retained-child recovery.

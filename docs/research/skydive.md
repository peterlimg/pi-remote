# A local Skydive-style assistant on a 24 GB Mac

December 24, 2026. The goal is to guide someone through a live Mac app or operate it while they watch and steer. The [coding model comparison](local-coding-models.md) measures a different workload. A fast text model may still take seconds to locate a button or miss that the user changed windows.

## What Skydive does

[OpenAI's announcement](https://openai.com/index/meet-skydive/) describes streaming desktop video and microphone audio to a model while actions are underway. The [user guide](https://learn.chatgpt.com/docs/features/skydive) confirms that it can highlight controls, act before a spoken instruction ends, accept corrections and yield to keyboard or mouse input. [Guide versus act](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows) is the key distinction: “Where is dark mode?” should point at the switch. “Turn it on” should change it.

OpenAI reports roughly two minutes per OSWorld 2.1 task versus eleven minutes with its earlier computer-use system at similar accuracy using the same model. The comparison is with OpenAI's previous system, not a local Mac benchmark. A native desktop client does not mean local inference.

[Gaocegege's analysis](https://gaocegege.com/Blog/genai/codex-skydive) is based on static inspection of the Mac client. The author describes a hotkey helper, a native engine and a host app. The engine combines video with changes to the macOS Accessibility tree, keeps the active display sharp, rejects stale clicks after screen changes and cancels queued actions when the user takes control. These implementation details are the author's findings, not a public API contract.

## Which model to test

| Model | OSWorld 2.1 | ScreenSpot Pro, original |
|---|---:|---:|
| Muse Glimmer 1.5 30B | 32.1 | 72.6 |
| Qwen3.8 27B | 22.4 | 60.2 |
| Qwen4 35B A3B | 17.2 | 70.0 |
| Qwen3.5 9B | Not comparable | 65.2 |

[Meta's model card](https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B) reports the first three rows at xhigh reasoning effort. [Qwen's 9B card](https://huggingface.co/Qwen/Qwen3.5-9B) reports OSWorld-Verified, a different evaluation. ScreenSpot tests finding a target in a screenshot. OSWorld tests completing tasks. None of these scores measures the speed or accuracy of a compressed build on this Mac.

Start with Qwen3.5 9B as the lower-memory baseline. Compare Muse Glimmer 1.5 for harder visual tasks. [Meta's Mac runtime](https://github.com/meta-models/muse-inference) defaults to text only. Its [Metal INT4 vision model file](https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B-ExecuTorch/tree/main/metal-int4-text-vision) is about 17.9 GB on disk, not a peak memory measurement. The model takes text, images and video, not microphone audio. Use separate local speech recognition. Check memory pressure with the target apps running before assuming the vision model fits comfortably.

## Smallest experiment

1. Start with a typed question about one app. Read the focused window's accessibility labels, roles and bounds. Request a cropped screenshot only when those are insufficient. Draw a highlight without clicking. The installed `agent-desktop` CLI can supply an initial accessibility snapshot and window screenshot.
2. On an explicit request to act, recheck the window and target, perform one reversible action, then verify the result. Stop on user input or focus change, discard pending actions and require fresh observations. Keep this independent of model response time. Exclude secure fields and require separate confirmation before sending, deleting or sharing.
3. Add local speech recognition and test interruption mid-command. Keep model inference on the Mac and disable automatic cloud fallback. Continuous video to a remote model is unnecessary for this first test.

Compare both models on the same labeled control, a toolbar icon without a useful label, and an interruption just before a click. Record correct highlights, verified actions, median and slowest time to first correct highlight, memory pressure and swap growth. A click after takeover fails the test regardless of speed. These are proposed checks, not measured results.

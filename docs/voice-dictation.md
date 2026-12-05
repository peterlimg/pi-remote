# ChatGPT dictation

Select a live `openai-codex` model and tap the microphone beside Send. Stop keeps the transcript as an editable draft. Send waits for the buffered audio and trailing words; cancel queued delivery if the transcript needs correction. Recognition can miss the final words of a long recording.

## Account and privacy

The Mac uses the current Codex sign-in under `CODEX_HOME` or `~/.codex`; it may differ from Pi's account. The phone sends audio directly to OpenAI over WebRTC. The selected chat model does not transcribe it. Microphone permission, WebRTC, AudioWorklet and HTTPS (or localhost) are required. A working login is not evidence of unlimited access or a stable public API.

## Verification

`npm run test:voice` exercises the host and browser with synthetic microphone audio and a simulated external peer. It does not measure physical iPhone capture, recognition accuracy or subscription entitlement. To check the live service explicitly, run `npm run test:voice -- --live-file /path/to/synthetic-speech.wav` with synthetic speech ending in “The orange bicycle is parked beside the library.” Never substitute a private recording. See [the dictation experiments](research/phone-direct-dictation.md) for the protocol evidence.

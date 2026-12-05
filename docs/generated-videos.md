# Deliver a generated video

Inspect the final export for sensitive content. If the user asked for a redacted version, attach only that version. For a screenshot, use `read` on the image instead.

```sh
node scripts/attach-videos.mjs edited.mp4
```

End the assistant reply with the command's stdout, after a blank line, outside any code fence. Do not append anything after it. The command stages a private copy, not a public download. Prefer H.264 MP4 for phone playback.

On the phone, open the thumbnail menu and choose **Download video**, then **Save Video** or **Save to Files** where supported. A cached preview is not a permanent copy. A local Markdown link is not an attachment.

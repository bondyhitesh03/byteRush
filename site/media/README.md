# Website media

Everything here is captured from the real ByteRush app.

- `*.webp`: screenshots (2400 px wide)
- `*.mp4`: screen recordings, each with a `-poster.jpg`
  - `playground`, `errors`, `notebook`, `notes`: recorded fully offline
  - `coach`, `photo`, `grading`: the AI features. The explanations, hints, photo reading, solution,
    hidden-test results and score are real Gemini answers, fetched through the online demo with a Gemini key.

## Optional recordings

Any extra spot marked with `data-optional-media="media/<file>.mp4"` in `index.html` fills in automatically once
the file is here and listed in `manifest.json`:

```json
{ "recordings": ["<file>.mp4"] }
```

## Version 1.1 media

Recorded from the real app (the updated ByteRush, on a separate demo data folder) by driving a real ByteRush window in
Electron with real clicks and key presses: photos with Electron's own page capture at 2x (2400 x 1500 WebP), videos
with Chromium's recorder, re-encoded to standard H.264 MP4 with macOS `avconvert`.

- `debugger`, `ai-ask`: `.mp4` with a `-poster.jpg` (1600 x 1000)
- `ai-ask.mp4`, `ai-review.webp`, `ai-tests.webp`: real Gemini answers, fetched with a Gemini key while recording
- photos: `projects`, `terminal`, `debugger`, `dryrun`, `coach-kind`, `ai-review`, `ai-tests`, `practice-hub`,
  `mock-interview`, `roadmap`, `history`, `backup` (`.webp`)

## Version 1.2 media

Recorded the same way, from the packaged 1.2.0 app on a demo data folder.

- `intel`, `lesson`, `projects`: `.mp4` with a `-poster.jpg`. `intel` uses the example project built into the app
  (it has a missing module, a circular import and unused code on purpose)
- photos: `intel-problems`, `intel-impact`, `intel-explain` (a real Gemini answer), `git`, `terminal` (`.webp`)

## Smaller copies

The page never sends a 2400 px picture to a small slot. Each screenshot used on the page has a 1200 px copy (`-1200.webp`)
and, where it appears as a thumbnail, a 640 px one (`-640.webp`); video posters are `-poster-1200.webp`. The full-size file
opens when a picture is enlarged. If you replace a screenshot, regenerate its copies too.

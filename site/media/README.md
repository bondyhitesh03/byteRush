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

## Still to capture (features in the next version)

The docs page (`docs.html`) describes these in text only. Before announcing the release, record real screenshots at the
same 2400 px width as the rest and add them to `index.html` / `docs.html`:

- Playground with 📁 Files open: a Java project with packages, tabs, and the project running
- Debug tab paused at a breakpoint (variables tree, call stack, highlighted line), and a dry-run table
- 🕘 Code history with the side-by-side diff
- ✨ AI tab: Ask with a reviewed change (diff dialog), Review squiggles, Tests with pass/fail
- Error Coach showing the error type, line and concept
- Learn: the visualiser mid-sort with the code line highlighted; a roadmap
- Progress → Daily & interviews (daily challenge, mock interview timer) and Analytics
- The Git and Terminal panel under a project
- Settings → Backup & restore and "What needs what"

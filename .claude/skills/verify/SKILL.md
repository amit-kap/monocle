---
name: verify
description: Check a finished change in the real editor, in a hidden browser. Use before committing a change to what Monocle does or shows.
---

# Verify a change in Monocle

Use the page in a hidden browser. Never run `npm run tauri dev`, never open the installed Monocle, and never use `--headed`.

1. Start `npm run dev`. It serves sample notes from memory, so no real file changes.
2. With `agent-browser --session verify-monocle`, open `http://localhost:1420` and do what the item's `Done when:` says: click, type, drag.
3. Take screenshots outside the project, in light and dark, and look at them. Check `errors`.
4. Close the session and stop the server you started.

This does not reach the Rust side: real files, git and the Mac menus. If the change is there, say what was not checked.

Try one thing near the change that could have broken. Then report pass or fail, with what you did and what you saw.

Judge only this change. It does not replace `Verify:`.

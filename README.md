# Competitive-Programming-Practice-Hub

Practice Codeforces, CSES, and olympiad problems from oj.uz in one Chrome or Edge extension. Edit C++, run samples locally with Clang/WebAssembly, and submit using your existing judge logins. There is no backend or build step.

## Quick start

1. Install Node.js 22 or later. Compiler setup also uses the built-in `tar.exe` on Windows or `unzip` on macOS and Linux.
2. Clone the repository and install the compiler assets:

   ```sh
   git clone https://github.com/profrutilla/Competitive-Programming-Practice-Hub.git
   cd Competitive-Programming-Practice-Hub
   node scripts/setup-clang.mjs
   ```

   The script downloads and verifies `clang-assets.zip` from the [compiler asset release](https://github.com/profrutilla/Competitive-Programming-Practice-Hub/releases/tag/clang-assets-v1). If the release hasn't been published yet or you already have the matching archive, run `node scripts/setup-clang.mjs --from "path/to/clang-assets.zip"`.
3. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, then choose **Load unpacked** and select the repository root.
4. Open **CF Practice** from the toolbar. Enter your Codeforces handle when prompted, and sign in on each judge's own site before submitting there.

## Architecture

| Path | Responsibility |
| --- | --- |
| `manifest.json`, `background.js`, `app.html` | Manifest V3 entry points and app shell |
| `core/` | Codeforces API client, tracker, recommendations, and in-process route dispatch |
| `helper/` | Chrome messaging and Codeforces statement/submission integration |
| `js/` | UI, shared editor and judge interface, IndexedDB storage, and C++ worker orchestration |
| `js/cses/` | CSES client, page parsing, and judge adapter |
| `js/ojuz/` | Olympiad lists, graders, PDF statements, and judge adapter |
| `vendor/` | Bundled CodeMirror, KaTeX, and PDF.js |
| `js/clang/` | Clang/WebAssembly runtime files installed from the release, kept out of Git history |

The extension uses Chrome APIs and site permissions for judge integration. Serving the files on a website does not replace the extension.

## Update without losing data

Run `git pull` in the same checkout, then click **Reload** for CF Practice on the browser's extensions page and reopen the app. If a future update changes the compiler asset release, rerun `node scripts/setup-clang.mjs` before reloading. Do not uninstall the extension to update it: removing it deletes its browser-local code and settings.

## Checks

Run `node scripts/check.mjs` to validate manifest resource paths and check first-party JavaScript syntax. The same checks run in GitHub Actions and do not require the compiler download. See `README.txt` for usage notes and third-party licenses.

# Competitive-Programming-Practice-Hub

**CF Practice is a Chrome and Edge browser extension for practicing Codeforces, CSES, and oj.uz problems.** Edit C++, run samples locally with Clang/WebAssembly, and submit using your existing judge logins. Node.js is needed to set up the compiler from a Git checkout, not to run the extension. There is no backend or build step.

## Quick start

1. Install Node.js 22 or later. Compiler setup also uses the built-in `tar.exe` on Windows or `unzip` on macOS and Linux.
2. Clone the repository and install the compiler assets:

   ```sh
   git clone https://github.com/profrutilla/Competitive-Programming-Practice-Hub.git
   cd Competitive-Programming-Practice-Hub
   node scripts/setup-clang.mjs
   ```

   The roughly 173 MB of compiler files are not included in the checkout. The script normally downloads and verifies `clang-assets.zip` from the [compiler asset release](https://github.com/profrutilla/Competitive-Programming-Practice-Hub/releases/tag/clang-assets-v1). **The release download currently returns HTTP 404.** Local C++ runs from a fresh checkout require the matching archive until the release asset is published. If you already have that archive, install it with `node scripts/setup-clang.mjs --from "path/to/clang-assets.zip"`.
3. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, then choose **Load unpacked** and select the repository root.
4. Open **CF Practice** from the toolbar. Enter your Codeforces handle when prompted, and sign in on each judge's own site before submitting there.

## Using the extension

- **Ctrl+Enter** runs samples (or runs custom input if that field is focused). **Ctrl+Shift+Enter** submits to the selected judge. On macOS, Command also works in place of Ctrl.
- Use the theme button in the top right to switch between light and dark mode. The first local run may take a few seconds while the compiler loads.
- If the app asks you to check your submissions first, check the judge's submission list before trying again.

### Judges

- **Codeforces:** Enter your handle to track solved problems and sign in at [Codeforces](https://codeforces.com/) in the same browser to submit.
- **CSES:** Browse the CSES Problem Set and run samples without an account. [Sign in to CSES](https://cses.fi/login) in the same browser to submit and see what you've solved. The extension does not collect your password. Interactive tasks cannot be run against samples in the extension.
- **oj.uz:** Choose IOI, APIO, JOI, CEOI, Baltic OI, Balkan OI, or Singapore NOI above the problem list. Practice days are excluded. For tasks with an official library grader, implement the function it calls rather than writing `main()`. When sample files are unavailable, the extension tries to read samples from the PDF statement. You can read statements and run samples without an account; [sign in to oj.uz](https://oj.uz/login) in the same browser to submit and see your points. The first load of an olympiad with many contests may take longer. If the tab reports a site-access problem, reload the extension and check **Details → Site access**.

### Local compiler limits

- Local samples use Clang/WebAssembly, whereas Codeforces uses GCC for its GCC language options. GCC's `ext/pb_ds` headers are not available in the local compiler.
- A thrown C++ exception stops the local program rather than entering a `catch` block. Very deep recursion can fail locally even if it works on Codeforces.
- Decimal sample outputs are compared with a small tolerance.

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

Run `git pull` in the same checkout, then click **Reload** for CF Practice on the browser's extensions page and reopen the app. If a future update changes the compiler asset release, rerun `node scripts/setup-clang.mjs` before reloading. Your code, lists, and settings are stored in the browser. Do not uninstall the extension to update it: removing the extension deletes that local data.

## Checks

Run `node scripts/check.mjs` to validate manifest resource paths, check first-party JavaScript syntax, and run regression tests. The same checks run in GitHub Actions and do not require the compiler download.

## Third-party licenses

- Clang/LLVM: Apache-2.0 with LLVM exceptions; packaged by YoWASP (ISC).
- [CodeMirror](vendor/codemirror.LICENSE) and [KaTeX](vendor/katex/LICENSE): MIT.
- [PDF.js](vendor/pdfjs/LICENSE): Apache-2.0.

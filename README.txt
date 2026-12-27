CF PRACTICE, BROWSER VERSION
Nothing to run or install on the PC. Works in Chrome and Edge.

SET UP (once)
1. Extract the whole ZIP to a folder you will keep, such as Documents.
2. Open chrome://extensions (in Edge: edge://extensions).
3. Turn on Developer mode.
4. Click "Load unpacked" and choose the cf-practice-browser folder.
   The app opens in a new tab. Later, click its icon in the toolbar.
5. Type your Codeforces handle when the app asks.
6. Sign in at https://codeforces.com in the same browser.

USE
Ctrl+Enter runs the samples. Ctrl+Shift+Enter submits.
The first run takes a few seconds while the compiler loads.
The button at the top right switches between light and dark.

NEW IN 2.6.0
- The oj.uz tab also has APIO, JOI, CEOI, Baltic OI, Balkan OI and Singapore
  NOI. Choose one above the list. Practice days are gone.
- Where oj.uz has no sample files, the app reads the samples from the PDF.
- A sample output with decimals may differ by 0.000001.
Your code, lists and settings stay as they are.

CSES
The CSES tab lists the CSES Problem Set, apart from the Codeforces lists.
Reading tasks and running samples works without an account. To submit and to
see what you solved, sign in at https://cses.fi/login in the same browser.
The app never sees your password.
Interactive tasks have no samples to run here.

OJ.UZ
The oj.uz tab lists the problems of the IOI, APIO, JOI, CEOI, Baltic OI,
Balkan OI and Singapore NOI, without practice days. Where a problem has an
official grader you fill in the function that it calls, so there is no main().
Reading and running work without an account. To submit and to see your points,
sign in at https://oj.uz/login in the same browser. The app contacts oj.uz
only while you use this tab. An olympiad is read when you first open it: APIO
takes a second, JOI with its 39 contests about half a minute.

UPDATE TO A NEWER ZIP
1. Extract it over the old folder (replace the files).
2. Click the reload arrow on CF Practice at chrome://extensions (in Edge:
   edge://extensions).
3. Reopen the app.
Do not click Remove: that deletes your saved code.
The browser does not ask about the new sites oj.uz and static.oj.uz. If the
oj.uz tab says that it may not open them, click the reload arrow again and
look under Details, Site access.

GOOD TO KNOW
- Samples are compiled with Clang; Codeforces uses GCC. Nearly all contest
  code works in both, but GCC's ext/pb_ds headers are missing here.
- catch blocks do not run here: a thrown exception stops the program.
- Very deep recursion can fail here and still work on Codeforces.
- If a message says to check your submissions first, do that before you
  submit again.
- Your code is saved in this browser. Removing the extension deletes it.

LICENCES
Clang/LLVM: Apache-2.0 with LLVM exceptions, packaged by YoWASP (ISC).
CodeMirror and KaTeX: MIT. PDF.js: Apache-2.0.

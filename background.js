// The browser-only app: opens the app page, and runs the Codeforces helper from the same worker.
import './helper/background.js';

const APP = chrome.runtime.getURL('app.html');

async function openApp() {
  const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'] })
    .then((all) => all.filter((c) => c.documentUrl?.startsWith(APP) && c.tabId >= 0));
  if (open) {
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: APP });
  }
}

chrome.action.onClicked.addListener(openApp);
chrome.runtime.onInstalled.addListener(({ reason }) => { if (reason === 'install') openApp(); });

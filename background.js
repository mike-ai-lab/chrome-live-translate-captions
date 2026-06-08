// background.js — service worker
// Opens/closes the session tab and relays messages between popup, session, and content script.

const SESSION_URL = chrome.runtime.getURL('session.html');
let sessionTabId = null;

async function openSessionTab() {
  // Reuse existing session tab if still open
  if (sessionTabId !== null) {
    try {
      await chrome.tabs.get(sessionTabId);
      return; // already open
    } catch (_) {
      sessionTabId = null;
    }
  }
  const tab = await chrome.tabs.create({ url: SESSION_URL, active: false });
  sessionTabId = tab.id;
}

async function closeSessionTab() {
  if (sessionTabId !== null) {
    try { await chrome.tabs.remove(sessionTabId); } catch (_) {}
    sessionTabId = null;
  }
}

// Clean up if session tab is manually closed
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === sessionTabId) {
    sessionTabId = null;
    chrome.storage.session.set({ sessionStopped: true, stopReason: 'session_tab_closed' });
    chrome.storage.session.remove(['isRunning', 'runningMode', 'runningTabId']);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

  // Popup: start session
  if (msg.action === 'popupStart') {
    openSessionTab().then(() => {
      // Get stream ID for the target tab
      chrome.tabCapture.getMediaStreamId({ targetTabId: msg.tabId }, (streamId) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        // Give the session tab a moment to load, then send start command
        setTimeout(() => {
          chrome.tabs.sendMessage(sessionTabId, {
            action: 'sessionStart',
            streamId,
            tabId:  msg.tabId,
            mode:   msg.mode,
            lang:   msg.lang
          });
        }, 800);
        sendResponse({ ok: true });
      });
    });
    return true;
  }

  // Popup: stop session
  if (msg.action === 'popupStop') {
    if (sessionTabId !== null) {
      chrome.tabs.sendMessage(sessionTabId, { action: 'sessionStop' }).catch(() => {});
    }
    closeSessionTab();
    sendResponse({ ok: true });
    return;
  }

  // Session tab sends a caption → forward to content script on the target tab
  if (msg.action === 'caption' && msg.tabId) {
    chrome.tabs.sendMessage(msg.tabId, {
      action: 'caption', text: msg.text, sticky: msg.sticky
    }).catch(() => {});
    return;
  }

  // Popup relays overlay control to content script
  if ((msg.action === 'start' || msg.action === 'stop' || msg.action === 'updateStyle') && msg.tabId) {
    chrome.tabs.sendMessage(msg.tabId, msg).catch(() => {});
    return;
  }
});

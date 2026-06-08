// content.js — caption display only
// Receives caption text from popup.js and renders it on the page
// No speech recognition here — zero frame/origin issues

if (window.self === window.top) { // top frame only

let captionDiv = null;
let hideTimer = null;

let style = { fontSize: 20, textColor: '#ffffff', bgColor: '#000000', bgOpacity: 85, fontFamily: 'Arial' };
chrome.storage.sync.get(style, (s) => { style = s; if (captionDiv) applyStyle(); });

chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {

  if (req.action === 'start') {
    ensureOverlay();
    sendResponse({ ok: true });

  } else if (req.action === 'stop') {
    removeOverlay();
    sendResponse({ ok: true });

  } else if (req.action === 'caption') {
    ensureOverlay();
    clearTimeout(hideTimer);
    captionDiv.textContent = req.text;
    if (!req.sticky && req.text) {
      hideTimer = setTimeout(() => { if (captionDiv) captionDiv.textContent = ''; }, 4500);
    }
    sendResponse({ ok: true });

  } else if (req.action === 'updateStyle') {
    style = req.settings;
    if (captionDiv) applyStyle();
    sendResponse({ ok: true });

  } else if (req.action === 'getStatus') {
    sendResponse({ ok: true });
  }
  return true;
});

function ensureOverlay() {
  if (captionDiv) return;
  captionDiv = document.createElement('div');
  captionDiv.id = 'realtime-caption-overlay';
  document.body.appendChild(captionDiv);
  applyStyle();
}

function removeOverlay() {
  clearTimeout(hideTimer);
  if (captionDiv) { captionDiv.remove(); captionDiv = null; }
}

function applyStyle() {
  if (!captionDiv) return;
  const hex = style.bgColor;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  captionDiv.style.fontSize = style.fontSize + 'px';
  captionDiv.style.color = style.textColor;
  captionDiv.style.background = 'rgba(' + r + ',' + g + ',' + b + ',' + (style.bgOpacity / 100) + ')';
  captionDiv.style.fontFamily = style.fontFamily;
}

} // end top-frame guard

// popup.js — UI only
// Sends start/stop/settings commands to background.js.
// All recognition and translation runs in offscreen.js (survives popup closing).

let activeTab   = null;
let isRunning   = false;
let currentMode = 'translate';
let pollTimer   = null;
let logBuffer   = '';

// ---- elements ---------------------------------------------------------------

const startBtn       = document.getElementById('startBtn');
const stopBtn        = document.getElementById('stopBtn');
const statusEl       = document.getElementById('status');
const debugLogEl     = document.getElementById('debugLog');
const sourceLangEl   = document.getElementById('sourceLang');
const langRowEl      = document.getElementById('langRow');
const fontSizeEl     = document.getElementById('fontSize');
const fontSizeValEl  = document.getElementById('fontSizeVal');
const bgOpacityEl    = document.getElementById('bgOpacity');
const bgOpacityValEl = document.getElementById('bgOpacityVal');

// ---- collapsible sections ---------------------------------------------------

document.getElementById('styleToggle').addEventListener('click', () => {
  document.getElementById('styleSection').classList.toggle('open');
});
document.getElementById('debugToggle').addEventListener('click', () => {
  document.getElementById('debugSection').classList.toggle('open');
});

// ---- mode toggle ------------------------------------------------------------

document.getElementById('modeTranslate').addEventListener('click', () => setMode('translate'));
document.getElementById('modeTranscribe').addEventListener('click', () => setMode('transcribe'));

function setMode(mode) {
  currentMode = mode;
  document.getElementById('modeTranslate').classList.toggle('active', mode === 'translate');
  document.getElementById('modeTranscribe').classList.toggle('active', mode === 'transcribe');
  langRowEl.style.display = (mode === 'translate') ? 'block' : 'none';
  log('Mode: ' + mode);
}

// ---- debug log --------------------------------------------------------------

function log(msg) {
  const time = new Date().toLocaleTimeString('en', { hour12: false });
  logBuffer += '[' + time + '] ' + msg + '\n';
  debugLogEl.textContent = logBuffer;
  debugLogEl.scrollTop = debugLogEl.scrollHeight;
}

document.getElementById('copyLogBtn').addEventListener('click', () => {
  navigator.clipboard.writeText(logBuffer).then(() => {
    const btn = document.getElementById('copyLogBtn');
    btn.textContent = '✅ Copied!';
    setTimeout(() => { btn.textContent = '📋 Copy Log'; }, 1800);
  }).catch(() => {
    const ta = document.createElement('textarea');
    ta.value = logBuffer;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  });
});

document.getElementById('clearLogBtn').addEventListener('click', () => {
  logBuffer = '';
  debugLogEl.textContent = '';
});

// ---- status bar -------------------------------------------------------------

function setStatus(type, msg) {
  statusEl.className = type;
  statusEl.textContent = msg;
  statusEl.style.display = type ? 'block' : 'none';
}

// ---- settings ---------------------------------------------------------------

function loadSettings() {
  chrome.storage.sync.get(
    { fontSize: 20, textColor: '#ffffff', bgColor: '#000000', bgOpacity: 85, fontFamily: 'Arial' },
    (s) => {
      fontSizeEl.value              = s.fontSize;
      fontSizeValEl.textContent     = s.fontSize + 'px';
      document.getElementById('textColor').value  = s.textColor;
      document.getElementById('bgColor').value    = s.bgColor;
      bgOpacityEl.value             = s.bgOpacity;
      bgOpacityValEl.textContent    = s.bgOpacity + '%';
      document.getElementById('fontFamily').value = s.fontFamily;
    }
  );
}

fontSizeEl.addEventListener('input',  (e) => { fontSizeValEl.textContent  = e.target.value + 'px'; });
bgOpacityEl.addEventListener('input', (e) => { bgOpacityValEl.textContent = e.target.value + '%'; });

document.getElementById('applyBtn').addEventListener('click', () => {
  const settings = {
    fontSize:   parseInt(fontSizeEl.value),
    textColor:  document.getElementById('textColor').value,
    bgColor:    document.getElementById('bgColor').value,
    bgOpacity:  parseInt(bgOpacityEl.value),
    fontFamily: document.getElementById('fontFamily').value
  };
  chrome.storage.sync.set(settings);
  // Send style update directly to content script
  if (activeTab) {
    chrome.tabs.sendMessage(activeTab.id, { action: 'updateStyle', settings }).catch(() => {});
  }
  setStatus('ok', 'Style applied.');
  setTimeout(() => setStatus('', ''), 1800);
});

// ---- mic permission check ---------------------------------------------------

async function checkMicPermission() {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' });
    const warning = document.getElementById('micWarning');
    warning.style.display = status.state !== 'granted' ? 'block' : 'none';
    status.onchange = () => { warning.style.display = status.state !== 'granted' ? 'block' : 'none'; };
  } catch (_) {}
}

document.getElementById('micFixLink').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

// ---- poll for errors/stop from offscreen ------------------------------------

function startPolling() {
  pollTimer = setInterval(async () => {
    const data = await chrome.storage.session.get(['lastError', 'sessionStopped', 'stopReason']);
    if (data.lastError) {
      log('Error: ' + data.lastError);
      setStatus('error', data.lastError);
      await chrome.storage.session.remove('lastError');
    }
    if (data.sessionStopped) {
      log('Session ended: ' + (data.stopReason || 'unknown'));
      isRunning = false;
      startBtn.style.display = 'block';
      stopBtn.style.display  = 'none';
      if (statusEl.className !== 'error') setStatus('', '');
      chrome.storage.session.remove(['isRunning', 'runningMode', 'runningTabId']);
      stopPolling();
      await chrome.storage.session.remove(['sessionStopped', 'stopReason']);
    }
  }, 800);
}

function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = null;
}

// ---- start ------------------------------------------------------------------

startBtn.addEventListener('click', async () => {
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab) { setStatus('error', 'No active tab found.'); return; }

  log('Starting — tab=' + activeTab.id + ' mode=' + currentMode + ' lang=' + sourceLangEl.value);
  startBtn.style.display = 'none';
  stopBtn.style.display  = 'block';
  setStatus('info', 'Starting...');

  // Clear any previous session flags
  await chrome.storage.session.remove(['lastError', 'sessionStopped', 'stopReason']);

  // Tell content script to show overlay
  chrome.tabs.sendMessage(activeTab.id, { action: 'start' }).catch(() => {});

  // Tell background to capture tab audio and start offscreen session
  chrome.runtime.sendMessage({
    action: 'popupStart',
    tabId:  activeTab.id,
    mode:   currentMode,
    lang:   sourceLangEl.value
  }, (res) => {
    if (chrome.runtime.lastError || (res && !res.ok)) {
      const err = (res && res.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'Failed to start';
      log('Start failed: ' + err);
      setStatus('error', err);
      startBtn.style.display = 'block';
      stopBtn.style.display  = 'none';
      return;
    }
    isRunning = true;
    setStatus('info', currentMode === 'translate' ? 'Translating...' : 'Transcribing...');
    log('Session started.');
    chrome.storage.session.set({ isRunning: true, runningMode: currentMode, runningTabId: activeTab.id });
    startPolling();
  });
});

// ---- stop -------------------------------------------------------------------

stopBtn.addEventListener('click', async () => {
  log('User stopped.');
  stopPolling();
  isRunning = false;
  startBtn.style.display = 'block';
  stopBtn.style.display  = 'none';
  setStatus('', '');
  chrome.storage.session.remove(['isRunning', 'runningMode', 'runningTabId']);
  if (activeTab) {
    chrome.tabs.sendMessage(activeTab.id, { action: 'stop' }).catch(() => {});
  }
  chrome.runtime.sendMessage({ action: 'popupStop' });
});

// ---- init -------------------------------------------------------------------

loadSettings();
checkMicPermission();
chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
  activeTab = tabs[0] || null;
  log('Ready — tab=' + (activeTab && activeTab.id));

  // Restore running state if a session was already active before popup was closed
  const data = await chrome.storage.session.get(['isRunning', 'runningMode', 'runningTabId']);
  if (data.isRunning && data.runningTabId === (activeTab && activeTab.id)) {
    isRunning = true;
    currentMode = data.runningMode || 'translate';
    setMode(currentMode);
    startBtn.style.display = 'none';
    stopBtn.style.display  = 'block';
    setStatus('info', currentMode === 'translate' ? 'Translating...' : 'Transcribing...');
    log('Session already running — resumed UI.');
    startPolling();
  }
});

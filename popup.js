// popup.js
// Recognition runs HERE in the popup — no content script involvement for audio/speech.
// Content script only receives caption text to display.

let activeTab = null;
let mediaStream = null;
let audioContext = null;
let sourceNode = null;
let destNode = null;
let recognition = null;
let isRunning = false;
const cache = new Map();

// ---- debug log --------------------------------------------------------------

let debugVisible = false;
const debugLog = document.getElementById('debugLog');

function log(msg) {
  const time = new Date().toLocaleTimeString('en', { hour12: false });
  debugLog.textContent += '[' + time + '] ' + msg + '\n';
  debugLog.scrollTop = debugLog.scrollHeight;
}

document.getElementById('debugToggle').addEventListener('click', () => {
  debugVisible = !debugVisible;
  debugLog.style.display = debugVisible ? 'block' : 'none';
  document.getElementById('clearLog').style.display = debugVisible ? 'block' : 'none';
  document.getElementById('debugToggle').textContent = debugVisible ? 'Hide Debug Log' : 'Show Debug Log';
});
document.getElementById('clearLog').addEventListener('click', () => { debugLog.textContent = ''; });

// ---- settings ---------------------------------------------------------------

function loadSettings() {
  chrome.storage.sync.get({
    fontSize: 20, textColor: '#ffffff', bgColor: '#000000', bgOpacity: 85, fontFamily: 'Arial'
  }, (s) => {
    document.getElementById('fontSize').value = s.fontSize;
    document.getElementById('fontSizeVal').textContent = s.fontSize + 'px';
    document.getElementById('textColor').value = s.textColor;
    document.getElementById('bgColor').value = s.bgColor;
    document.getElementById('bgOpacity').value = s.bgOpacity;
    document.getElementById('bgOpacityVal').textContent = s.bgOpacity + '%';
    document.getElementById('fontFamily').value = s.fontFamily;
  });
}

document.getElementById('fontSize').addEventListener('input', (e) => {
  document.getElementById('fontSizeVal').textContent = e.target.value + 'px';
});
document.getElementById('bgOpacity').addEventListener('input', (e) => {
  document.getElementById('bgOpacityVal').textContent = e.target.value + '%';
});

document.getElementById('applyBtn').addEventListener('click', async () => {
  const settings = {
    fontSize: parseInt(document.getElementById('fontSize').value),
    textColor: document.getElementById('textColor').value,
    bgColor: document.getElementById('bgColor').value,
    bgOpacity: parseInt(document.getElementById('bgOpacity').value),
    fontFamily: document.getElementById('fontFamily').value
  };
  chrome.storage.sync.set(settings);
  sendToTab({ action: 'updateStyle', settings });
  document.getElementById('status').textContent = 'Style applied!';
  setTimeout(() => setStatus(isRunning), 1500);
});

// ---- UI ---------------------------------------------------------------------

function setStatus(running) {
  document.getElementById('status').textContent = running ? 'Translating...' : '';
  document.getElementById('startBtn').style.display = running ? 'none' : 'block';
  document.getElementById('stopBtn').style.display = running ? 'block' : 'none';
}

function sendToTab(msg) {
  if (activeTab) chrome.tabs.sendMessage(activeTab.id, msg, { frameId: 0 }).catch(() => {});
}

// ---- translation ------------------------------------------------------------

async function translateToEnglish(text) {
  const key = 'auto:' + text;
  if (cache.has(key)) return cache.get(key);
  try {
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx'
      + '&sl=auto&tl=en&dt=t&q=' + encodeURIComponent(text);
    const data = await (await fetch(url)).json();
    const result = data[0].map(i => i[0]).join('');
    cache.set(key, result);
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    log('Translated: ' + result);
    return result;
  } catch (e) {
    log('Translation error: ' + e.message);
    return text;
  }
}

// ---- recognition (runs in popup, no frame issues) ---------------------------

function startRecognition(sourceLang, stream) {
  if (!('webkitSpeechRecognition' in window)) {
    log('ERROR: webkitSpeechRecognition not available in popup');
    sendToTab({ action: 'caption', text: 'Speech recognition not supported.' });
    return;
  }

  // Fork stream: one path keeps tab audio playing, other feeds recognizer
  audioContext = new AudioContext();
  sourceNode = audioContext.createMediaStreamSource(stream);
  sourceNode.connect(audioContext.destination); // keep audio audible

  destNode = audioContext.createMediaStreamDestination();
  sourceNode.connect(destNode);

  recognition = new webkitSpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.lang = (sourceLang === 'auto') ? '' : sourceLang;

  log('Recognition starting, lang="' + recognition.lang + '"');

  let lastFinal = '';

  recognition.onstart = () => {
    log('Recognition started OK');
    sendToTab({ action: 'caption', text: 'Listening...', sticky: true });
  };

  recognition.onresult = async (event) => {
    let finalText = '';
    let interimText = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const t = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText += t + ' ';
      else interimText += t;
    }

    if (!finalText && interimText.trim()) {
      sendToTab({ action: 'caption', text: interimText.trim(), sticky: true });
      return;
    }

    const final = finalText.trim();
    if (!final || final === lastFinal) return;
    lastFinal = final;
    log('Heard: ' + final);

    const translated = await translateToEnglish(final);
    sendToTab({ action: 'caption', text: translated, sticky: false });
  };

  recognition.onerror = (event) => {
    if (event.error === 'not-allowed') {
      log('ERROR: not-allowed — mic permission denied in popup context');
      sendToTab({ action: 'caption', text: 'Error: mic permission denied.', sticky: true });
      stopAll();
      setStatus(false);
    } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
      log('Recognition error: ' + event.error);
    }
  };

  recognition.onend = () => {
    if (isRunning) {
      setTimeout(() => {
        if (isRunning && recognition) {
          try { recognition.start(); } catch (_) {}
        }
      }, 250);
    }
  };

  try {
    recognition.start();
  } catch (e) {
    log('start() threw: ' + e.message);
    sendToTab({ action: 'caption', text: 'Could not start: ' + e.message, sticky: true });
    stopAll();
    setStatus(false);
  }
}

// ---- start / stop -----------------------------------------------------------

function stopAll() {
  isRunning = false;
  if (recognition) { try { recognition.abort(); } catch (_) {} recognition = null; }
  if (sourceNode) { try { sourceNode.disconnect(); } catch (_) {} sourceNode = null; }
  if (destNode) { try { destNode.disconnect(); } catch (_) {} destNode = null; }
  if (audioContext) { try { audioContext.close(); } catch (_) {} audioContext = null; }
  if (mediaStream) { mediaStream.getTracks().forEach(t => t.stop()); mediaStream = null; }
  sendToTab({ action: 'stop' });
  log('Stopped');
}

document.getElementById('startBtn').addEventListener('click', async () => {
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const sourceLang = document.getElementById('sourceLang').value;
  log('Start: tab=' + activeTab.id + ' lang=' + sourceLang);
  setStatus(true);

  // Step 1: request mic permission for the extension popup via getUserMedia.
  // This is required for webkitSpeechRecognition to work in extension pages.
  // We immediately stop the mic stream — we only need the permission grant.
  try {
    const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micStream.getTracks().forEach(t => t.stop());
    log('Mic permission granted');
  } catch (e) {
    log('Mic permission denied: ' + e.message);
    document.getElementById('status').textContent = 'Allow microphone access when prompted, then try again';
    setStatus(false);
    return;
  }

  // Step 2: capture tab audio
  chrome.tabCapture.capture({ audio: true, video: false }, (stream) => {
    if (chrome.runtime.lastError || !stream) {
      const err = (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'No stream';
      log('tabCapture failed: ' + err);
      document.getElementById('status').textContent = 'Error: ' + err;
      setStatus(false);
      return;
    }
    log('Capture OK, tracks=' + stream.getAudioTracks().length);
    isRunning = true;
    mediaStream = stream;

    sendToTab({ action: 'start' });
    startRecognition(sourceLang, stream);
  });
});

document.getElementById('stopBtn').addEventListener('click', () => {
  log('Stop');
  stopAll();
  setStatus(false);
});

// ---- init -------------------------------------------------------------------

document.addEventListener('DOMContentLoaded', async () => {
  loadSettings();
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  log('Ready, tab=' + (activeTab && activeTab.id));
});

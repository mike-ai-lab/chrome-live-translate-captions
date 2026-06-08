// session.js
// Runs in a dedicated extension tab — has mic permission, stays open.
// Handles speech recognition + translation and sends captions to content script via background.

let recognition  = null;
let audioContext = null;
let sourceNode   = null;
let mediaStream  = null;
let isRunning    = false;
let currentMode  = 'translate';
let currentTabId = null;
let retryCount   = 0;
const MAX_RETRIES = 5;
const cache = new Map();
const logEl = document.getElementById('log');

function log(msg) {
  const time = new Date().toLocaleTimeString('en', { hour12: false });
  logEl.textContent += '[' + time + '] ' + msg + '\n';
  logEl.scrollTop = logEl.scrollHeight;
}

// ---- incoming messages ------------------------------------------------------

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'sessionStart') {
    currentMode  = msg.mode;
    currentTabId = msg.tabId;
    retryCount   = 0;
    log('Session start — mode=' + currentMode + ' tab=' + currentTabId);
    startSession(msg.streamId, msg.lang);
  }
  if (msg.action === 'sessionStop') {
    log('Stop received.');
    stopAll();
  }
});

// ---- helpers ----------------------------------------------------------------

function sendCaption(text, sticky) {
  chrome.runtime.sendMessage({ action: 'caption', tabId: currentTabId, text, sticky });
}

function signalError(error) {
  log('ERROR: ' + error);
  chrome.storage.session.set({ lastError: error });
}

function signalStopped(reason) {
  log('Stopped: ' + reason);
  chrome.storage.session.set({ sessionStopped: true, stopReason: reason });
}

// ---- translation ------------------------------------------------------------

async function translateToEnglish(text) {
  const key = text.trim().toLowerCase();
  if (cache.has(key)) return cache.get(key);
  try {
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx'
      + '&sl=auto&tl=en&dt=t&q=' + encodeURIComponent(text);
    const res  = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data   = await res.json();
    const result = data[0].map(i => i[0]).join('');
    cache.set(key, result);
    if (cache.size > 150) cache.delete(cache.keys().next().value);
    return result;
  } catch (e) {
    log('Translation error: ' + e.message);
    return text;
  }
}

// ---- session ----------------------------------------------------------------

async function startSession(streamId, lang) {
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId
        }
      },
      video: false
    });
  } catch (e) {
    signalError('Could not capture tab audio: ' + e.message);
    signalStopped('capture_failed');
    return;
  }

  const tracks = mediaStream.getAudioTracks();
  if (tracks.length === 0) {
    signalError('No audio detected on this tab. Play some audio first.');
    signalStopped('no_audio');
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
    return;
  }

  log('Tab audio captured — tracks=' + tracks.length);

  // Keep tab audio audible
  audioContext = new AudioContext();
  sourceNode   = audioContext.createMediaStreamSource(mediaStream);
  sourceNode.connect(audioContext.destination);

  isRunning = true;
  startRecognition(lang);
}

// ---- recognition ------------------------------------------------------------

function startRecognition(lang) {
  if (!('webkitSpeechRecognition' in window)) {
    signalError('Speech recognition not supported.');
    signalStopped('not_supported');
    return;
  }

  recognition = new webkitSpeechRecognition();
  recognition.continuous      = true;
  recognition.interimResults  = true;
  recognition.maxAlternatives = 1;
  recognition.lang            = (lang === 'auto') ? '' : lang;

  log('Recognition starting — lang="' + recognition.lang + '"');
  sendCaption('🎧 Listening...', true);

  let lastFinal = '';

  recognition.onstart = () => {
    retryCount = 0;
    log('Recognition active.');
  };

  recognition.onresult = async (event) => {
    let finalText = '', interimText = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const t = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText   += t + ' ';
      else                          interimText += t;
    }

    if (!finalText && interimText.trim()) {
      sendCaption(interimText.trim(), true);
      return;
    }

    const final = finalText.trim();
    if (!final || final === lastFinal) return;
    lastFinal = final;
    log('Heard: ' + final);

    if (currentMode === 'translate') {
      const translated = await translateToEnglish(final);
      log('Translated: ' + translated);
      sendCaption(translated, false);
    } else {
      sendCaption(final, false);
    }
  };

  recognition.onerror = (event) => {
    if (event.error === 'no-speech' || event.error === 'aborted') return;
    log('Recognition error: ' + event.error);
    if (event.error === 'not-allowed') {
      signalError('Microphone access denied. Open extension options and click Allow Microphone.');
      stopAll();
      signalStopped('not_allowed');
    }
  };

  recognition.onend = () => {
    if (!isRunning) return;
    if (retryCount >= MAX_RETRIES) {
      signalError('Recognition stopped after too many retries.');
      stopAll();
      signalStopped('max_retries');
      return;
    }
    retryCount++;
    setTimeout(() => {
      if (isRunning && recognition) {
        try { recognition.start(); } catch (_) {}
      }
    }, 300);
  };

  try { recognition.start(); } catch (e) {
    signalError('Could not start recognition: ' + e.message);
    stopAll();
    signalStopped('start_failed');
  }
}

// ---- stop -------------------------------------------------------------------

function stopAll() {
  isRunning = false;
  if (recognition)  { try { recognition.abort(); }     catch (_) {} recognition  = null; }
  if (sourceNode)   { try { sourceNode.disconnect(); } catch (_) {} sourceNode   = null; }
  if (audioContext) { try { audioContext.close(); }     catch (_) {} audioContext = null; }
  if (mediaStream)  { mediaStream.getTracks().forEach(t => t.stop()); mediaStream = null; }
}

log('Session page ready.');

document.getElementById('grantBtn').addEventListener('click', async () => {
  const result = document.getElementById('result');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(t => t.stop());
    result.className = 'ok';
    result.textContent = '✅ Microphone access granted! You can close this tab and use the extension.';
    document.getElementById('grantBtn').disabled = true;
  } catch (e) {
    result.className = 'err';
    result.textContent = '❌ ' + (e.message || 'Permission denied. Check Chrome site settings and try again.');
  }
});

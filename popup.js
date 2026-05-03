/* =============================================
   StudyThread — popup.js
   ============================================= */

(function () {
  'use strict';

  const linkedCountEl  = document.getElementById('linked-count');
  const pendingCountEl = document.getElementById('pending-count');
  const totalCountEl   = document.getElementById('total-count');
  const apiKeyInput    = document.getElementById('api-key-input');
  const saveKeyBtn     = document.getElementById('save-key-btn');
  const apiStatus      = document.getElementById('api-status');
  const clearAllBtn    = document.getElementById('clear-all-btn');
  const toast          = document.getElementById('toast');

  // ── Toast helper ──────────────────────────────────────────────────────────
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2000);
  }

  // ── Load stats for the active tab's URL ───────────────────────────────────
  function loadStats() {
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
      if (!tabs || !tabs[0]) return;
      const url = new URL(tabs[0].url);
      const key = url.hostname + url.pathname;

      chrome.storage.local.get([key], result => {
        const anchors = result[key] || [];
        const linked  = anchors.filter(a => a.status === 'linked').length;
        const pending = anchors.filter(a => a.status !== 'linked').length;
        const total   = anchors.length;

        linkedCountEl.textContent  = linked;
        pendingCountEl.textContent = pending;
        totalCountEl.textContent   = total;
      });
    });
  }

  // ── Load saved API key ────────────────────────────────────────────────────
  function loadApiKey() {
    chrome.storage.local.get(['anthropic_api_key'], result => {
      const key = result['anthropic_api_key'];
      if (key) {
        // Show masked version
        apiKeyInput.value = key;
        apiStatus.className = 'api-status success';
        apiStatus.textContent = '✓ API key saved';
      } else {
        apiStatus.className = 'api-status info';
        apiStatus.textContent = 'No key saved — topic labelling disabled';
      }
    });
  }

  // ── Save API key ──────────────────────────────────────────────────────────
  saveKeyBtn.addEventListener('click', () => {
    const key = apiKeyInput.value.trim();
    if (!key) {
      apiStatus.className = 'api-status error';
      apiStatus.textContent = 'Please enter a valid API key';
      return;
    }

    chrome.storage.local.set({ anthropic_api_key: key }, () => {
      apiStatus.className = 'api-status success';
      apiStatus.textContent = '✓ Saved! Topic labelling enabled.';
      showToast('API key saved ✓');
    });
  });

  // ── Clear all threads on current page ─────────────────────────────────────
  clearAllBtn.addEventListener('click', () => {
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
      if (!tabs || !tabs[0]) return;
      const url = new URL(tabs[0].url);
      const key = url.hostname + url.pathname;

      chrome.storage.local.remove([key], () => {
        // Tell the content script to clean up markers
        chrome.tabs.sendMessage(tabs[0].id, { action: 'clearAll' }, () => {
          // Ignore errors if content script isn't reachable
          if (chrome.runtime.lastError) {}
        });
        loadStats();
        showToast('All threads cleared');
      });
    });
  });

  // ── Listen for storage changes to keep stats live ─────────────────────────
  chrome.storage.onChanged.addListener(() => {
    loadStats();
  });

  // ── Boot ──────────────────────────────────────────────────────────────────
  loadStats();
  loadApiKey();

})();

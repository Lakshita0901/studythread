/* =============================================
   StudyThread — content.js
   Manual anchor→answer linking. No MutationObserver.
   Runs on claude.ai / chatgpt.com / chat.deepseek.com
   ============================================= */

(function () {
  'use strict';

  if (window.__studyThreadInit) return;
  window.__studyThreadInit = true;

  const PAGE_KEY = location.hostname + location.pathname;

  // ── State ─────────────────────────────────────────────────────────────────
  let activeCardId       = null;  // which anchor's card is open
  let savePillAnchorId   = null;  // which anchor the "💾 Save Answer" pill belongs to

  // ── Utilities ─────────────────────────────────────────────────────────────
  function uid() {
    return 'st_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  }
  function trunc(text, len) {
    if (!text) return '';
    return text.length > len ? text.slice(0, len) + '…' : text;
  }

  // ── Scroll helpers — use scrollIntoView, works in all scroll containers ───
  function scrollToAIMessage(msgIndex) {
    const el = getAIMessages()[msgIndex];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function scrollToAnchorSpan(anchorId) {
    const el = document.querySelector(`.st-anchor-span[data-st-id="${anchorId}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      loadAnchors(anchors => {
        const a = anchors.find(x => x.id === anchorId);
        if (a && a.anchorMsgIndex != null) scrollToAIMessage(a.anchorMsgIndex);
      });
    }
  }

  // ── Site-specific: AI message elements ───────────────────────────────────
  function getAIMessages() {
    const host = location.hostname;
    if (host.includes('claude.ai')) {
      const r = Array.from(document.querySelectorAll('[data-testid="assistant-message"]'));
      if (r.length) return r;
      return Array.from(document.querySelectorAll('.font-claude-message, .prose'))
        .filter(el => !el.closest('[data-testid="human-turn"]'));
    }
    if (host.includes('chatgpt.com')) {
      return Array.from(document.querySelectorAll('[data-message-author-role="assistant"]'));
    }
    if (host.includes('deepseek.com')) {
      const ds = Array.from(document.querySelectorAll('[class*="ds-markdown"]'));
      if (ds.length) return ds.map(el => el.closest('[class*="message"]') || el);
      return Array.from(document.querySelectorAll('[class*="message"][class*="assistant"]'));
    }
    return Array.from(document.querySelectorAll('[data-message-author-role="assistant"]'));
  }

  // ── Storage ───────────────────────────────────────────────────────────────
  function loadAnchors(cb) {
    chrome.storage.local.get([PAGE_KEY], r => cb(r[PAGE_KEY] || []));
  }
  function saveAnchors(anchors, cb) {
    chrome.storage.local.set({ [PAGE_KEY]: anchors }, cb);
  }
  function updateAnchor(id, patch, cb) {
    loadAnchors(anchors => {
      const i = anchors.findIndex(a => a.id === id);
      if (i === -1) return cb && cb(anchors);
      anchors[i] = Object.assign({}, anchors[i], patch);
      saveAnchors(anchors, () => cb && cb(anchors));
    });
  }

  // ── Claude API: optional topic label ─────────────────────────────────────
  async function getTopicLabel(text) {
    return new Promise(resolve => {
      chrome.storage.local.get(['anthropic_api_key'], async r => {
        if (!r.anthropic_api_key) return resolve(null);
        try {
          const res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
              'x-api-key': r.anthropic_api_key,
              'anthropic-version': '2023-06-01',
              'content-type': 'application/json',
              'anthropic-dangerous-direct-browser-access': 'true'
            },
            body: JSON.stringify({
              model: 'claude-haiku-4-5-20251001',
              max_tokens: 20,
              messages: [{ role: 'user', content: `In 3-4 words max, what topic is this text about: "${text}". Reply with topic name only.` }]
            })
          });
          if (!res.ok) return resolve(null);
          const d = await res.json();
          resolve(d?.content?.[0]?.text?.trim() || null);
        } catch { resolve(null); }
      });
    });
  }

  // =========================================================================
  // SEND QUESTION TO CHAT INPUT
  // =========================================================================

  function sendQuestionToChat(questionText) {
    const inputEl =
      document.querySelector('#prompt-textarea') ||
      document.querySelector('div[contenteditable="true"][data-virtualkeyboard-exclusion]') ||
      document.querySelector('div[contenteditable="true"][data-lexical-editor]') ||
      document.querySelector('div[contenteditable="true"]') ||
      document.querySelector('textarea[placeholder]');

    if (!inputEl) {
      console.warn('StudyThread: Could not find chat input box');
      return;
    }

    inputEl.focus();

    if (inputEl.getAttribute('contenteditable') === 'true') {
      document.execCommand('selectAll', false, null);
      document.execCommand('delete', false, null);
      document.execCommand('insertText', false, questionText);
    } else {
      // Plain textarea fallback
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(inputEl, questionText);
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }

    setTimeout(() => {
      const sendBtn =
        document.querySelector('[data-testid="send-button"]') ||
        document.querySelector('button[aria-label="Send prompt"]') ||
        document.querySelector('button[aria-label*="Send"]');
      if (sendBtn && !sendBtn.disabled) {
        sendBtn.click();
        console.log('StudyThread: Question sent via send button');
      } else {
        inputEl.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter', code: 'Enter', keyCode: 13,
          bubbles: true, cancelable: true
        }));
        console.log('StudyThread: Question sent via Enter key');
      }
    }, 300);
  }

  // =========================================================================
  // "💾 Save Answer" FLOATING PILL
  // =========================================================================

  function showSaveAnswerPill(anchorId) {
    // Remove any existing pill (only one at a time)
    removeSaveAnswerPill();
    savePillAnchorId = anchorId;

    const pill = document.createElement('button');
    pill.id = 'st-save-answer-pill';
    pill.dataset.stId = anchorId;
    pill.textContent = '💾 Save Answer';
    pill.title = "Click when you've read the AI's answer to link it";

    pill.addEventListener('click', () => {
      onSaveAnswerClicked(anchorId);
    });

    document.body.appendChild(pill);
  }

  function removeSaveAnswerPill() {
    const el = document.getElementById('st-save-answer-pill');
    if (el) el.remove();
    savePillAnchorId = null;
  }

  function onSaveAnswerClicked(anchorId) {
    // Guard: check anchor is still in "waiting" status
    loadAnchors(anchors => {
      const anchor = anchors.find(a => a.id === anchorId);
      if (!anchor || anchor.status !== 'waiting') return;

      const aiMsgs = getAIMessages();
      if (!aiMsgs.length) {
        alert('StudyThread: No AI message found yet. Wait for the reply and try again.');
        return;
      }

      const answerMsgIndex = aiMsgs.length - 1;
      const answerEl       = aiMsgs[answerMsgIndex];
      const answerScrollY  = answerEl
        ? answerEl.getBoundingClientRect().top + window.scrollY
        : window.scrollY;

      console.log('StudyThread: Answer saved! msgIndex =', answerMsgIndex);

      updateAnchor(anchorId, {
        status: 'linked',
        answerMsgIndex,
        answerScrollY
      }, updated => {
        const fullAnchor = updated.find(a => a.id === anchorId);

        // Remove the floating pill
        removeSaveAnswerPill();

        // Inject amber return pill at top of answer message
        injectReturnPill(fullAnchor, answerEl);

        // Update bookmark icon tooltip
        document.querySelectorAll(`.st-bookmark-icon[data-st-id="${anchorId}"]`)
          .forEach(icon => { icon.title = 'Linked! Click to see answer'; });

        // If the card is open for this anchor, refresh to STATE 3
        if (activeCardId === anchorId) {
          const icon = document.querySelector(`.st-bookmark-icon[data-st-id="${anchorId}"]`);
          if (icon) showFloatingCard(anchorId, icon);
        }
      });
    });
  }

  // =========================================================================
  // "↑ Return to confusion point" AMBER PILL  (injected into answer message)
  // =========================================================================

  function injectReturnPill(anchor, msgEl) {
    if (!msgEl) return;
    if (msgEl.querySelector(`.st-return-pill[data-st-id="${anchor.id}"]`)) return;

    const pill = document.createElement('div');
    pill.className = 'st-return-pill';
    pill.dataset.stId = anchor.id;
    pill.textContent = '↑ Return to confusion point';
    pill.title = 'Click to scroll back to the highlighted text';
    pill.addEventListener('click', () => scrollToAnchorSpan(anchor.id));

    msgEl.insertBefore(pill, msgEl.firstChild);
  }

  // =========================================================================
  // FLOATING 🔖 CARD — 3 states
  // =========================================================================

  function showFloatingCard(anchorId, iconEl) {
    hideFloatingCard();
    activeCardId = anchorId;

    loadAnchors(anchors => {
      const anchor = anchors.find(a => a.id === anchorId);
      if (!anchor) return;

      const card = document.createElement('div');
      card.id = 'st-floating-card';
      card.dataset.stCard = anchorId;

      let stateBody = '';

      if (anchor.status === 'open') {
        // ── STATE 1: new — textarea + send button ──────────────────────────
        stateBody = `
          <textarea
            id="st-question-input"
            placeholder="Type your question here..."
            rows="2"
          ></textarea>
          <button class="st-card-btn" id="st-ask-link-btn">Ask &amp; Link →</button>
        `;
      } else if (anchor.status === 'waiting') {
        // ── STATE 2: question sent, waiting for user to click Save Answer ──
        stateBody = `
          <div class="st-card-question">${trunc(anchor.questionText || '', 80)}</div>
          <div class="st-card-waiting-note">
            Read the answer below, then click<br>
            <strong>💾 Save Answer</strong> at the bottom of the screen.
          </div>
        `;
      } else {
        // ── STATE 3: fully linked — both navigation buttons ────────────────
        stateBody = `
          <div class="st-card-question">${trunc(anchor.questionText || '', 80)}</div>
          <div class="st-card-nav-row">
            <button class="st-card-btn st-card-btn-answer" data-id="${anchorId}">⬇ See answer</button>
            <button class="st-card-btn st-card-btn-source" data-id="${anchorId}">↑ Return to source</button>
          </div>
        `;
      }

      card.innerHTML = `
        <div class="st-card-header">
          <div class="st-card-anchor-text">"${trunc(anchor.anchorText, 38)}"</div>
          <button class="st-card-close" id="st-card-close-btn">×</button>
        </div>
        ${anchor.topicLabel ? `<div class="st-card-topic">${anchor.topicLabel}</div>` : ''}
        ${stateBody}
        <button class="st-card-btn-delete" data-id="${anchorId}">🗑 Delete</button>
      `;

      document.body.appendChild(card);

      // Position below icon, clamped to viewport
      const rect = iconEl.getBoundingClientRect();
      let top  = rect.bottom + 6;
      let left = rect.left;
      if (left + 232 > window.innerWidth) left = window.innerWidth - 236;
      if (left < 4) left = 4;
      if (top + 240 > window.innerHeight) top = rect.top - 240 - 6;
      card.style.top  = top + 'px';
      card.style.left = left + 'px';

      // ── Close ─────────────────────────────────────────────────────────
      document.getElementById('st-card-close-btn').addEventListener('click', e => {
        e.stopPropagation(); hideFloatingCard();
      });

      // ── STATE 1: Ask & Link ────────────────────────────────────────────
      const askBtn = document.getElementById('st-ask-link-btn');
      if (askBtn) {
        askBtn.addEventListener('click', e => {
          e.stopPropagation();
          const textarea     = document.getElementById('st-question-input');
          const questionText = textarea ? textarea.value.trim() : '';
          if (!questionText) { textarea && textarea.focus(); return; }

          updateAnchor(anchorId, { status: 'waiting', questionText }, () => {
            sendQuestionToChat(questionText);
            hideFloatingCard();
            showSaveAnswerPill(anchorId);
          });
        });
      }

      // Ctrl+Enter submits textarea
      const textarea = document.getElementById('st-question-input');
      if (textarea) {
        textarea.addEventListener('keydown', e => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            document.getElementById('st-ask-link-btn')?.click();
          }
        });
        setTimeout(() => textarea.focus(), 50);
      }

      // ── STATE 3: See answer ────────────────────────────────────────────
      const ansBtn = card.querySelector('.st-card-btn-answer');
      if (ansBtn) {
        ansBtn.addEventListener('click', e => {
          e.stopPropagation();
          hideFloatingCard();
          loadAnchors(all => {
            const fresh = all.find(a => a.id === anchorId);
            if (fresh && fresh.answerMsgIndex != null) scrollToAIMessage(fresh.answerMsgIndex);
          });
        });
      }

      // ── STATE 3: Return to source ──────────────────────────────────────
      const srcBtn = card.querySelector('.st-card-btn-source');
      if (srcBtn) {
        srcBtn.addEventListener('click', e => {
          e.stopPropagation();
          hideFloatingCard();
          scrollToAnchorSpan(anchorId);
        });
      }

      // ── Delete ─────────────────────────────────────────────────────────
      card.querySelector('.st-card-btn-delete').addEventListener('click', e => {
        e.stopPropagation(); hideFloatingCard(); deleteAnchor(anchorId);
      });
    });
  }

  function hideFloatingCard() {
    const c = document.getElementById('st-floating-card');
    if (c) c.remove();
    activeCardId = null;
  }

  // Close card on outside click
  document.addEventListener('mousedown', e => {
    const card = document.getElementById('st-floating-card');
    if (card && !card.contains(e.target) && !e.target.classList.contains('st-bookmark-icon')) {
      hideFloatingCard();
    }
  });

  // =========================================================================
  // ANCHOR SPAN + BOOKMARK ICON
  // =========================================================================

  function wrapRangeAsAnchor(range, anchor) {
    try {
      const wrapper = document.createElement('span');
      wrapper.className = 'st-anchor-span';
      wrapper.dataset.stId = anchor.id;

      const frag = range.extractContents();
      wrapper.appendChild(frag);
      wrapper.appendChild(makeBookmarkIcon(anchor.id));
      range.insertNode(wrapper);
      return true;
    } catch (err) {
      console.warn('StudyThread: wrapRangeAsAnchor failed', err);
      return false;
    }
  }

  function makeBookmarkIcon(anchorId) {
    const icon = document.createElement('span');
    icon.className = 'st-bookmark-icon';
    icon.dataset.stId = anchorId;
    icon.textContent = '🔖';
    icon.title = 'StudyThread — click to ask about this';
    icon.addEventListener('click', e => {
      e.stopPropagation();
      if (activeCardId === anchorId) hideFloatingCard();
      else showFloatingCard(anchorId, icon);
    });
    return icon;
  }

  // ── Delete anchor completely ──────────────────────────────────────────────
  function deleteAnchor(id) {
    if (savePillAnchorId === id) removeSaveAnswerPill();

    const span = document.querySelector(`.st-anchor-span[data-st-id="${id}"]`);
    if (span) {
      const icon = span.querySelector('.st-bookmark-icon');
      if (icon) icon.remove();
      while (span.firstChild) span.parentNode.insertBefore(span.firstChild, span);
      span.remove();
    }
    document.querySelectorAll(`.st-return-pill[data-st-id="${id}"]`).forEach(el => el.remove());
    loadAnchors(anchors => saveAnchors(anchors.filter(a => a.id !== id)));
  }

  // ── TreeWalker: find anchor text in a message element and re-wrap it ──────
  function restoreAnchorInElement(msgEl, anchor) {
    if (!msgEl) return false;
    if (msgEl.querySelector(`.st-anchor-span[data-st-id="${anchor.id}"]`)) return true;

    const walker = document.createTreeWalker(msgEl, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.parentElement && (
          node.parentElement.closest('.st-anchor-span') ||
          node.parentElement.closest('.st-return-pill')
        )) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let node;
    while ((node = walker.nextNode())) {
      const idx = node.textContent.indexOf(anchor.anchorText);
      if (idx !== -1) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + anchor.anchorText.length);
        return wrapRangeAsAnchor(range, anchor);
      }
    }
    return false;
  }

  // =========================================================================
  // PART A — SELECTION POPUP & ANCHOR SAVING
  // =========================================================================

  let selectionPopup   = null;
  let pendingSelection = null;

  document.addEventListener('mouseup', e => {
    if (e.target.closest('#st-floating-card') ||
        e.target.closest('#st-selection-popup') ||
        e.target.id === 'st-save-answer-pill') return;

    const sel  = window.getSelection();
    const text = sel ? sel.toString().trim() : '';
    if (text.length > 3 && sel.rangeCount > 0) {
      pendingSelection = { text, range: sel.getRangeAt(0).cloneRange() };
      showSelectionPopup(e.clientX, e.clientY, text);
    } else {
      removeSelectionPopup();
    }
  });

  function showSelectionPopup(x, y, text) {
    removeSelectionPopup();
    selectionPopup = document.createElement('div');
    selectionPopup.id = 'st-selection-popup';
    selectionPopup.innerHTML = `
      <span class="st-popup-label">"${trunc(text, 28)}"</span>
      <button id="st-save-anchor-btn">🔖 Save Anchor</button>
    `;
    let left = x + 8, top = y - 50;
    if (left + 220 > window.innerWidth) left = x - 220;
    if (top < 8) top = y + 12;
    selectionPopup.style.left = left + 'px';
    selectionPopup.style.top  = top  + 'px';
    document.body.appendChild(selectionPopup);
    document.getElementById('st-save-anchor-btn').addEventListener('click', e => {
      e.stopPropagation(); saveAnchor();
    });
  }

  function removeSelectionPopup() {
    if (selectionPopup) { selectionPopup.remove(); selectionPopup = null; }
  }

  document.addEventListener('mousedown', e => {
    if (selectionPopup && !selectionPopup.contains(e.target)) removeSelectionPopup();
  });

  async function saveAnchor() {
    if (!pendingSelection) return;

    const aiMessages = getAIMessages();
    const range      = pendingSelection.range;
    let msgIndex = -1, targetMsgEl = null;

    // Prefer DOM containment
    for (let i = 0; i < aiMessages.length; i++) {
      if (aiMessages[i].contains(range.commonAncestorContainer)) {
        msgIndex = i; targetMsgEl = aiMessages[i]; break;
      }
    }
    // Fallback: closest above by position
    if (msgIndex === -1) {
      const rr = range.getBoundingClientRect();
      for (let i = aiMessages.length - 1; i >= 0; i--) {
        if (aiMessages[i].getBoundingClientRect().top <= rr.top + 10) {
          msgIndex = i; targetMsgEl = aiMessages[i]; break;
        }
      }
    }

    const anchorId = uid();
    const anchor = {
      id: anchorId,
      anchorText: pendingSelection.text,
      anchorScrollY: window.scrollY,
      anchorMsgIndex: msgIndex,
      timestamp: Date.now(),
      status: 'open',
      questionText: null,
      answerScrollY: null,
      answerMsgIndex: null,
      topicLabel: null
    };

    removeSelectionPopup();
    const savedRange = pendingSelection.range;
    pendingSelection = null;
    window.getSelection()?.removeAllRanges();

    wrapRangeAsAnchor(savedRange, anchor);

    loadAnchors(anchors => {
      anchors.push(anchor);
      saveAnchors(anchors, () => {
        // Open card immediately in STATE 1
        const icon = document.querySelector(`.st-bookmark-icon[data-st-id="${anchorId}"]`);
        if (icon) showFloatingCard(anchorId, icon);
      });
    });

    // Background: fetch topic label
    const topic = await getTopicLabel(anchor.anchorText);
    if (topic) updateAnchor(anchorId, { topicLabel: topic });
  }

  // =========================================================================
  // PAGE LOAD RESTORE
  // =========================================================================

  function restoreFromStorage() {
    loadAnchors(anchors => {
      if (!anchors.length) return;
      const aiMsgs = getAIMessages();

      anchors.forEach(anchor => {
        // Re-wrap anchor text in message element
        const msgEl = aiMsgs[anchor.anchorMsgIndex] || null;
        if (!document.querySelector(`.st-anchor-span[data-st-id="${anchor.id}"]`) && msgEl) {
          restoreAnchorInElement(msgEl, anchor);
        }

        // Restore return pill on answer message
        if (anchor.status === 'linked') {
          const answerEl = aiMsgs[anchor.answerMsgIndex] || null;
          injectReturnPill(anchor, answerEl);
        }

        // If page was refreshed while waiting, re-show the Save Answer pill
        if (anchor.status === 'waiting') {
          showSaveAnswerPill(anchor.id);
        }
      });
    });
  }

  // =========================================================================
  // BOOT
  // =========================================================================

  function boot() {
    restoreFromStorage();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    setTimeout(boot, 800);
  }

  // ── Popup: clear all ──────────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener(msg => {
    if (msg.action === 'clearAll') {
      removeSaveAnswerPill();
      hideFloatingCard();
      document.querySelectorAll('.st-anchor-span').forEach(span => {
        const icon = span.querySelector('.st-bookmark-icon');
        if (icon) icon.remove();
        while (span.firstChild) span.parentNode.insertBefore(span.firstChild, span);
        span.remove();
      });
      document.querySelectorAll('.st-return-pill').forEach(el => el.remove());
    }
  });

  // ── SPA navigation re-init ────────────────────────────────────────────────
  let lastHref = location.href;
  new MutationObserver(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      window.__studyThreadInit = false;
      hideFloatingCard();
      removeSaveAnswerPill();
      setTimeout(() => {
        if (!window.__studyThreadInit) {
          window.__studyThreadInit = true;
          boot();
        }
      }, 1200);
    }
  }).observe(document.body, { childList: true, subtree: true });

})();

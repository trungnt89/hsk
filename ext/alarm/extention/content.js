// content.js - Nhúng toàn bộ options.html lên màn hình hiện tại khi Assistive bật
(function() {
  const STORAGE_KEY_ASSISTIVE = 'assistive_enabled';
  let containerEl = null;

  function initAssistive() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;

    chrome.storage.local.get([STORAGE_KEY_ASSISTIVE], (data) => {
      if (data && data[STORAGE_KEY_ASSISTIVE] === true) {
        showAssistiveOverlay();
      }
    });

    // Lắng nghe thay đổi từ storage
    chrome.storage.onChanged.addListener((changes, namespace) => {
      if (namespace === 'local' && changes[STORAGE_KEY_ASSISTIVE]) {
        const isEnabled = changes[STORAGE_KEY_ASSISTIVE].newValue === true;
        if (isEnabled) {
          showAssistiveOverlay();
        } else {
          hideAssistiveOverlay();
        }
      }
    });

    // Lắng nghe tin nhắn trực tiếp từ popup
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg && msg.action === 'TOGGLE_ASSISTIVE') {
        if (msg.enabled) {
          showAssistiveOverlay();
        } else {
          hideAssistiveOverlay();
        }
        sendResponse({ success: true });
      }
    });
  }

  function createAssistiveElements() {
    if (document.getElementById('smart-alarm-assistive-root')) {
      return document.getElementById('smart-alarm-assistive-root');
    }

    const root = document.createElement('div');
    root.id = 'smart-alarm-assistive-root';

    const iconUrl = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL)
      ? chrome.runtime.getURL('icons/icon48.png')
      : '';
    const optionsUrl = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL)
      ? chrome.runtime.getURL('options.html?assistive=1')
      : 'options.html?assistive=1';

    root.innerHTML = `
      <div class="smart-alarm-assistive-bar" id="smartAlarmDragBar">
        <div class="smart-alarm-assistive-title">
          <img src="${iconUrl}" alt="Alarm">
          <span>Báo Thức Thông Minh Pro (Toàn màn hình)</span>
        </div>
        <div class="smart-alarm-assistive-actions">
          <button type="button" class="smart-alarm-assistive-btn" id="btnMinimizeAssistive" title="Thu nhỏ thành nút tròn">_</button>
          <button type="button" class="smart-alarm-assistive-btn close" id="btnCloseAssistive" title="Đóng toàn màn hình">✕ Đóng</button>
        </div>
      </div>
      <iframe class="smart-alarm-assistive-frame" src="${optionsUrl}" allow="autoplay; microphone"></iframe>
      <div class="smart-alarm-floating-badge" id="btnRestoreAssistive" title="Nhấn để mở bảng báo thức">
        <span>⏰ Báo Thức Pro</span>
      </div>
    `;

    document.documentElement.appendChild(root);

    // Kéo thả thanh tiêu đề
    setupDrag(root, root.querySelector('#smartAlarmDragBar'));

    // Nút thu nhỏ
    const btnMin = root.querySelector('#btnMinimizeAssistive');
    const badge = root.querySelector('#btnRestoreAssistive');
    btnMin.addEventListener('click', (e) => {
      e.stopPropagation();
      root.classList.add('minimized');
    });

    // Mở lại từ badge
    badge.addEventListener('click', () => {
      root.classList.remove('minimized');
    });

    // Nút tắt
    const btnClose = root.querySelector('#btnCloseAssistive');
    btnClose.addEventListener('click', (e) => {
      e.stopPropagation();
      chrome.storage.local.set({ [STORAGE_KEY_ASSISTIVE]: false });
      hideAssistiveOverlay();
    });

    return root;
  }

  function showAssistiveOverlay() {
    containerEl = createAssistiveElements();
    if (containerEl) {
      containerEl.classList.remove('hidden');
    }
  }

  function hideAssistiveOverlay() {
    if (containerEl) {
      containerEl.classList.add('hidden');
    }
  }

  function setupDrag(element, handle) {
    let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
    if (!handle) return;

    handle.onmousedown = dragMouseDown;

    function dragMouseDown(e) {
      if (e.target.tagName === 'BUTTON') return;
      e.preventDefault();
      pos3 = e.clientX;
      pos4 = e.clientY;
      document.onmouseup = closeDragElement;
      document.onmousemove = elementDrag;
    }

    function elementDrag(e) {
      e.preventDefault();
      pos1 = pos3 - e.clientX;
      pos2 = pos4 - e.clientY;
      pos3 = e.clientX;
      pos4 = e.clientY;

      const newTop = element.offsetTop - pos2;
      const newLeft = element.offsetLeft - pos1;

      // Giới hạn trong viewport
      const maxLeft = window.innerWidth - element.offsetWidth - 10;
      const maxTop = window.innerHeight - element.offsetHeight - 10;

      element.style.top = Math.max(10, Math.min(newTop, maxTop)) + 'px';
      element.style.left = Math.max(10, Math.min(newLeft, maxLeft)) + 'px';
      element.style.bottom = 'auto';
      element.style.right = 'auto';
    }

    function closeDragElement() {
      document.onmouseup = null;
      document.onmousemove = null;
    }
  }

  function formatCountdown(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    if (sec > 3600) {
      const hrs = Math.floor(sec / 3600);
      const mins = Math.floor((sec % 3600) / 60);
      const rem = sec % 60;
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  function initTabCountdown() {
    if (window.top !== window) return;
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;

    try {
      chrome.runtime.sendMessage({ action: 'GET_TAB_COUNTDOWN' }, (res) => {
        if (chrome.runtime.lastError || !res || !res.countdown) return;
        renderTabCountdownWidget(res.countdown);
      });
    } catch (e) {}
  }

  function renderTabCountdownWidget(state) {
    const existing = document.getElementById('smart-alarm-tab-countdown');
    if (existing) existing.remove();

    const box = document.createElement('div');
    box.id = 'smart-alarm-tab-countdown';
    box.innerHTML = `
      <span class="satc-badge">⏳</span>
      <div class="satc-info">
        <div class="satc-title"></div>
        <div class="satc-timer"></div>
      </div>
      <button type="button" class="satc-btn satc-keep" title="Hủy tự động đóng và giữ lại tab">Giữ lại</button>
      <button type="button" class="satc-btn satc-close" title="Đóng tab ngay">✕ Đóng</button>
    `;
    document.documentElement.appendChild(box);

    const titleEl = box.querySelector('.satc-title');
    const timerEl = box.querySelector('.satc-timer');
    const keepBtn = box.querySelector('.satc-keep');
    const closeBtn = box.querySelector('.satc-close');

    if (titleEl) titleEl.textContent = state.title || 'Báo thức Website';

    let intervalId = null;

    keepBtn.addEventListener('click', () => {
      if (intervalId) clearInterval(intervalId);
      chrome.runtime.sendMessage({ action: 'CANCEL_TAB_COUNTDOWN' }, () => {
        box.remove();
      });
    });

    closeBtn.addEventListener('click', () => {
      if (intervalId) clearInterval(intervalId);
      chrome.runtime.sendMessage({ action: 'CLOSE_MY_TAB' });
    });

    const updateTick = () => {
      if (state.playMode === 'duration') {
        const remSec = Math.max(0, Math.ceil((state.endTime - Date.now()) / 1000));
        const remStr = formatCountdown(remSec);
        const totalStr = formatCountdown(state.totalSeconds);
        if (remSec <= 0) {
          timerEl.textContent = `✅ Hết giờ (${totalStr}) - Đang đóng...`;
          if (intervalId) clearInterval(intervalId);
          chrome.runtime.sendMessage({ action: 'CLOSE_MY_TAB' });
          return;
        }
        timerEl.textContent = `Còn ${remStr} / ${totalStr}`;
      } else if (state.totalRepeats === 0) {
        timerEl.textContent = '♾️ Đang mở (Không tự đóng)';
        if (intervalId) clearInterval(intervalId);
      } else {
        const remStep = Math.max(0, Math.ceil((state.stepEndTime - Date.now()) / 1000));
        if (remStep <= 0 && state.remainingRepeats <= 1) {
          timerEl.textContent = `✅ Hết ${state.totalRepeats} lần - Đang đóng...`;
          if (intervalId) clearInterval(intervalId);
          chrome.runtime.sendMessage({ action: 'CLOSE_MY_TAB' });
          return;
        }
        timerEl.textContent = remStep <= 0
          ? `🔄 Đang chuyển lượt...`
          : `Còn ${state.remainingRepeats}/${state.totalRepeats} lần (${remStep}s)`;
      }
    };

    updateTick();
    if (state.playMode === 'duration' || state.totalRepeats > 0) {
      intervalId = setInterval(updateTick, 1000);
    }
  }

  // Khởi chạy khi trang tải xong
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initAssistive();
      initTabCountdown();
    });
  } else {
    initAssistive();
    initTabCountdown();
  }
})();

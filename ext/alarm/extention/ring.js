const ALARMS_STORAGE_KEY = 'smart_alarms_v2_light';

let currentType = 'tts';
let currentRepeat = 1;
let maxRepeats = 10;
let playMode = 'repeat';
let totalDurationSeconds = 0;
let remainingDurationSeconds = 0;
let durationIntervalId = null;
let websiteRepeatIntervalId = null;
let websiteStepSecondsLeft = 10;
const WEBSITE_SECONDS_PER_REPEAT = 10;
let childWebWindow = null;
let isStopped = false;
let isClosing = false;
let ttsTimeoutId = null;
let lastYtEndTime = 0;

document.addEventListener('DOMContentLoaded', async () => {
  const params = new URLSearchParams(window.location.search);
  const alarmId = params.get('id');

  const urlType = params.get('type') || '';
  const urlTitle = params.get('title') || '';
  const urlVid = params.get('vid') || '';
  const urlTtsText = params.get('ttsText') || '';
  const urlVoiceType = params.get('ttsVoiceType') || '';
  const urlGender = params.get('voiceGender') || '';
  const urlSpeed = params.get('voiceSpeed') ? parseFloat(params.get('voiceSpeed')) : undefined;
  const urlWebsiteUrl = params.get('websiteUrl') || '';
  const urlPlayMode = params.get('playMode') || '';
  const urlPlayDurationSeconds = params.get('playDurationSeconds') !== null ? Number(params.get('playDurationSeconds')) : undefined;
  const urlRepeat = params.get('repeatCount') !== null ? Number(params.get('repeatCount')) : undefined;
  const urlLoop = params.get('loop') !== null ? params.get('loop') === 'true' : undefined;
  const urlAuthToken = params.get('authToken') || '';

  // Khởi tạo alarm
  let alarm = {
    id: alarmId || '',
    title: urlTitle || 'Đã đến giờ hẹn!',
    type: urlType || (urlVid ? 'youtube' : 'tts'),
    playMode: urlPlayMode || 'repeat',
    playDurationSeconds: urlPlayDurationSeconds !== undefined ? urlPlayDurationSeconds : 0,
    repeatCount: urlRepeat !== undefined ? urlRepeat : 10,
    loop: urlLoop !== undefined ? urlLoop : true,
    vid: urlVid || 'fuXfT4Rv_WM',
    ttsText: urlTtsText || 'Đã đến giờ báo thức rồi!',
    ttsVoiceType: urlVoiceType || 'azure_male',
    voiceGender: urlGender || 'male',
    voiceSpeed: urlSpeed !== undefined && !isNaN(urlSpeed) ? urlSpeed : 1.0,
    authToken: urlAuthToken,
    websiteUrl: urlWebsiteUrl
  };

  // 1. Thử lấy từ chrome.storage.local
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local && alarmId) {
      const data = await chrome.storage.local.get(ALARMS_STORAGE_KEY);
      const alarms = data[ALARMS_STORAGE_KEY] || [];
      const found = alarms.find(a => a.id === alarmId);
      if (found) {
        alarm = { ...alarm, ...found };
      }
    }
  } catch (e) {}

  // 2. Thử lấy từ IndexedDB qua db.js
  if ((!alarm.title || alarm.title === 'Đã đến giờ hẹn!') && typeof getAllAlarms === 'function' && alarmId) {
    try {
      const idbAlarms = await getAllAlarms();
      const found = idbAlarms.find(a => a.id === alarmId);
      if (found) {
        alarm = { ...alarm, ...found };
      }
    } catch (e) {}
  }

  // 3. Thử lấy từ localStorage
  if ((!alarm.title || alarm.title === 'Đã đến giờ hẹn!') && alarmId) {
    try {
      const raw = localStorage.getItem(ALARMS_STORAGE_KEY) || localStorage.getItem('smart_alarms');
      if (raw) {
        const localAlarms = JSON.parse(raw);
        const found = localAlarms.find(a => a.id === alarmId);
        if (found) {
          alarm = { ...alarm, ...found };
        }
      }
    } catch (e) {}
  }

  // Ưu tiên các param từ URL nếu được truyền cụ thể
  if (urlType) alarm.type = urlType;
  if (urlTitle) alarm.title = urlTitle;
  if (urlVid) alarm.vid = urlVid;
  if (urlTtsText) alarm.ttsText = urlTtsText;
  if (urlVoiceType) alarm.ttsVoiceType = urlVoiceType;
  if (urlGender) alarm.voiceGender = urlGender;
  if (urlSpeed !== undefined && !isNaN(urlSpeed)) alarm.voiceSpeed = urlSpeed;
  if (urlWebsiteUrl) alarm.websiteUrl = urlWebsiteUrl;
  if (urlAuthToken) alarm.authToken = urlAuthToken;
  if (urlPlayMode) alarm.playMode = urlPlayMode;
  if (urlPlayDurationSeconds !== undefined && !isNaN(urlPlayDurationSeconds)) {
    alarm.playDurationSeconds = urlPlayDurationSeconds;
  }
  if (urlRepeat !== undefined && !isNaN(urlRepeat)) alarm.repeatCount = urlRepeat;

  currentType = alarm.type || 'tts';

  // Xác định chế độ phát: theo thời gian phát ('duration') hoặc theo số lần lặp lại ('repeat')
  playMode = alarm.playMode === 'duration' && Number(alarm.playDurationSeconds) > 0 ? 'duration' : 'repeat';
  totalDurationSeconds = playMode === 'duration' ? Math.max(1, Math.round(Number(alarm.playDurationSeconds))) : 0;
  remainingDurationSeconds = totalDurationSeconds;

  // Xác định số lần phát tối đa (khi ở chế độ repeat)
  // 0 = lặp vô tận, 1..N = số lần phát cụ thể
  maxRepeats = alarm.repeatCount !== undefined && !isNaN(Number(alarm.repeatCount))
    ? Math.max(0, Number(alarm.repeatCount))
    : 10;
  currentRepeat = 1;

  document.getElementById('hudTitle').textContent = alarm.title || 'Đã đến giờ hẹn!';
  updateRepeatDisplay();

  const updateClock = () => {
    const now = new Date();
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    const s = String(now.getSeconds()).padStart(2, '0');
    const timeStr = `${h}:${m}:${s}`;
    const hudTime = document.getElementById('hudTime');
    if (hudTime) hudTime.textContent = timeStr;
    const ttsClock = document.getElementById('ttsClock');
    if (ttsClock) ttsClock.textContent = timeStr;
    const webHudTime = document.getElementById('webHudTime');
    if (webHudTime) webHudTime.textContent = timeStr;
  };
  updateClock();
  setInterval(updateClock, 1000);

  if (currentType === 'website') {
    let finalUrl = (alarm.websiteUrl || '').trim();
    if (finalUrl) {
      if (!/^https?:\/\//i.test(finalUrl)) finalUrl = 'https://' + finalUrl;

      const floatingHeader = document.querySelector('.floating-header');
      if (floatingHeader) floatingHeader.style.display = 'none';

      try {
        if (typeof screen !== 'undefined') {
          window.moveTo(0, 0);
          window.resizeTo(screen.availWidth || window.outerWidth, screen.availHeight || window.outerHeight);
        }
      } catch (e) {}

      const webLayer = document.getElementById('webLayer');
      if (webLayer) webLayer.style.display = 'block';
      const webHudTitle = document.getElementById('webHudTitle');
      if (webHudTitle) webHudTitle.textContent = alarm.title || 'Thông báo';
      const webUrlDisplay = document.getElementById('webUrlDisplay');
      if (webUrlDisplay) webUrlDisplay.textContent = finalUrl;
      const webIframe = document.getElementById('webIframe');
      if (webIframe) webIframe.src = finalUrl;

      const btnOpenNow = document.getElementById('btnOpenWebNow');
      if (btnOpenNow) {
        btnOpenNow.addEventListener('click', () => {
          try {
            if (childWebWindow && !childWebWindow.closed) {
              childWebWindow.location.href = finalUrl;
              childWebWindow.focus();
            } else {
              childWebWindow = window.open(finalUrl, '_blank');
            }
          } catch (e) {}
        });
      }

      updateRepeatDisplay();
      if (playMode === 'duration') {
        startDurationCountdown();
      } else if (maxRepeats > 0) {
        startWebsiteRepeatCountdown();
      }
    } else {
      currentType = 'tts';
      alarm.type = 'tts';
      alarm.ttsText = 'Đã đến giờ mở Website theo hẹn nhưng chưa có địa chỉ web!';
    }
  }

  if (currentType === 'tts') {
    document.getElementById('ttsLayer').style.display = 'block';
    document.getElementById('ttsTitle').textContent = alarm.title || 'Lời nhắc bằng giọng đọc';
    document.getElementById('ttsText').textContent = `"${alarm.ttsText || 'Đã đến giờ báo thức rồi!'}"`;

    let effectiveToken = (alarm.authToken || '').trim();
    if (!effectiveToken && typeof localStorage !== 'undefined') {
      effectiveToken = (localStorage.getItem('azure_tts_token') || localStorage.getItem('gsheet_auth_token') || '').trim();
    }

    let vType = alarm.ttsVoiceType || (alarm.voiceGender === 'female' ? 'azure_female' : 'azure_male');
    let icon = '👨';
    let badge = 'Nam của Azure (Mặc định)';
    let badgeBg = '#1d4ed8';

    if (!effectiveToken && vType !== 'browser_default') {
      icon = '🌐';
      badge = 'Tiếng Việt trình duyệt (Chưa có token)';
      badgeBg = '#d97706';
    } else if (vType === 'azure_female') {
      icon = '👩';
      badge = 'Nữ của Azure (vi-VN-HoaiMyNeural)';
      badgeBg = '#7c3aed';
    } else if (vType === 'browser_default') {
      icon = '🌐';
      badge = 'Mặc định trình duyệt (Tiếng Việt)';
      badgeBg = '#059669';
    }

    document.getElementById('ttsGenderIcon').textContent = icon;
    document.getElementById('ttsGenderBadge').textContent = badge;
    document.getElementById('ttsGenderBadge').style.background = badgeBg;

    updateRepeatDisplay();
    if (playMode === 'duration') startDurationCountdown();
    startTtsLoop(alarm.ttsText, vType, alarm.voiceSpeed || 1, effectiveToken);
  } else if (currentType === 'youtube') {
    // Chế độ YouTube
    document.getElementById('ytLayer').style.display = 'block';
    const vid = alarm.vid || 'fuXfT4Rv_WM';
    const iframe = document.getElementById('ytIframe');

    // Nếu lặp vô tận (maxRepeats === 0) hoặc phát theo thời gian: bật loop=1&playlist=${vid} để phát liên tục
    // Nếu có số lần lặp giới hạn (playMode === 'repeat' && maxRepeats > 0): tắt loop của YouTube để bắt sự kiện kết thúc (ended)
    const isInfinite = playMode === 'duration' || maxRepeats === 0;
    iframe.src = `https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&mute=0&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}&widget_referrer=${encodeURIComponent(window.location.origin)}${isInfinite ? `&loop=1&playlist=${vid}` : ''}`;

    setupYouTubeListener(vid);
    updateRepeatDisplay();
    if (playMode === 'duration') startDurationCountdown();
  }

  const handleStop = () => {
    isStopped = true;
    stopAllAudio();
    closeChildWebWindow();
    closeAlarmWindow();
  };

  const handleSnooze = () => {
    isStopped = true;
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ action: 'SNOOZE_ALARM', alarmId: alarm.id, minutes: 5 });
    }
    stopAllAudio();
    closeChildWebWindow();
    closeAlarmWindow();
  };

  document.getElementById('btnStop')?.addEventListener('click', handleStop);
  document.getElementById('btnWebCornerClose')?.addEventListener('click', handleStop);
  document.getElementById('btnSnooze')?.addEventListener('click', handleSnooze);
});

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

function startDurationCountdown() {
  if (durationIntervalId) {
    clearInterval(durationIntervalId);
    durationIntervalId = null;
  }
  updateRepeatDisplay();
  durationIntervalId = setInterval(() => {
    if (isStopped || isClosing) {
      clearInterval(durationIntervalId);
      durationIntervalId = null;
      return;
    }
    remainingDurationSeconds = Math.max(0, remainingDurationSeconds - 1);
    updateRepeatDisplay();
    if (remainingDurationSeconds <= 0) {
      clearInterval(durationIntervalId);
      durationIntervalId = null;
      handleAllRepeatsFinished();
    }
  }, 1000);
}

function startWebsiteRepeatCountdown() {
  if (websiteRepeatIntervalId) {
    clearInterval(websiteRepeatIntervalId);
    websiteRepeatIntervalId = null;
  }
  websiteStepSecondsLeft = WEBSITE_SECONDS_PER_REPEAT;
  updateRepeatDisplay();

  websiteRepeatIntervalId = setInterval(() => {
    if (isStopped || isClosing) {
      clearInterval(websiteRepeatIntervalId);
      websiteRepeatIntervalId = null;
      return;
    }
    websiteStepSecondsLeft = Math.max(0, websiteStepSecondsLeft - 1);
    if (websiteStepSecondsLeft <= 0) {
      if (currentRepeat >= maxRepeats) {
        clearInterval(websiteRepeatIntervalId);
        websiteRepeatIntervalId = null;
        handleAllRepeatsFinished();
        return;
      }
      currentRepeat++;
      websiteStepSecondsLeft = WEBSITE_SECONDS_PER_REPEAT;
    }
    updateRepeatDisplay();
  }, 1000);
}

/**
 * Cập nhật hiển thị đếm ngược theo số lần còn lại hoặc thời gian còn lại
 */
function updateRepeatDisplay() {
  const hudRepeat = document.getElementById('hudRepeat');
  const ttsRepeatStatus = document.getElementById('ttsRepeatStatus');
  const webCountdownInline = document.getElementById('webCountdownInline');

  let hudText = '';
  let ttsText = '';
  let webInlineText = '';

  if (playMode === 'duration') {
    const remStr = formatCountdown(remainingDurationSeconds);
    const totalStr = formatCountdown(totalDurationSeconds);
    hudText = `⏳ Còn: ${remStr} / ${totalStr}`;
    ttsText = `⏳ Thời gian còn lại: ${remStr} / ${totalStr} (Lượt ${currentRepeat})`;
    webInlineText = `⏳ Còn ${remStr} / ${totalStr} — Tự động đóng khi hết giờ`;
  } else if (maxRepeats === 0) {
    hudText = `♾️ Không giới hạn (Lượt ${currentRepeat})`;
    ttsText = `♾️ Đang phát lượt ${currentRepeat} (Không giới hạn)`;
    webInlineText = '♾️ Không giới hạn (chỉ đóng khi bấm Tắt)';
  } else {
    const remainingRepeats = Math.max(0, maxRepeats - currentRepeat + 1);
    if (currentType === 'website') {
      hudText = `⏳ Còn: ${remainingRepeats}/${maxRepeats} lần (${websiteStepSecondsLeft}s)`;
      webInlineText = `⏳ Còn ${remainingRepeats}/${maxRepeats} lần (${websiteStepSecondsLeft}s) — Tự động đóng khi về 0`;
    } else {
      hudText = `⏳ Còn: ${remainingRepeats}/${maxRepeats} lần`;
    }
    ttsText = `⏳ Đếm ngược: Còn ${remainingRepeats} / ${maxRepeats} lần (Đang phát lượt ${currentRepeat})`;
  }

  if (hudRepeat) hudRepeat.textContent = hudText;
  if (ttsRepeatStatus) ttsRepeatStatus.textContent = ttsText;
  if (webCountdownInline) webCountdownInline.textContent = webInlineText;
}

/**
 * Xử lý khi đã hoàn thành toàn bộ số lần phát hoặc hết thời gian phát: Tự động đóng cửa sổ
 */
function handleAllRepeatsFinished() {
  if (isStopped || isClosing) return;
  isClosing = true;

  const hudRepeat = document.getElementById('hudRepeat');
  const ttsRepeatStatus = document.getElementById('ttsRepeatStatus');
  const webCountdownInline = document.getElementById('webCountdownInline');

  if (playMode === 'duration') {
    const totalStr = formatCountdown(totalDurationSeconds);
    if (hudRepeat) {
      hudRepeat.textContent = `✅ Hết giờ (${totalStr}) - Đang đóng...`;
      hudRepeat.classList.add('finished');
    }
    if (ttsRepeatStatus) {
      ttsRepeatStatus.textContent = `✅ Đã hết ${totalStr}. Tự động đóng cửa sổ báo thức...`;
      ttsRepeatStatus.style.color = '#34d399';
    }
    if (webCountdownInline) {
      webCountdownInline.textContent = `✅ Đã hết ${totalStr} — Tự động đóng cửa sổ...`;
      webCountdownInline.style.color = '#34d399';
    }
  } else {
    if (hudRepeat) {
      hudRepeat.textContent = `✅ Hết ${maxRepeats} lần (0/${maxRepeats}) - Đang đóng...`;
      hudRepeat.classList.add('finished');
    }
    if (ttsRepeatStatus) {
      ttsRepeatStatus.textContent = `✅ Đã hoàn thành ${maxRepeats}/${maxRepeats} lần. Tự động đóng cửa sổ...`;
      ttsRepeatStatus.style.color = '#34d399';
    }
    if (webCountdownInline) {
      webCountdownInline.textContent = `✅ Đã xong ${maxRepeats} lần — Tự động đóng cửa sổ...`;
      webCountdownInline.style.color = '#34d399';
    }
  }

  stopAllAudio();
  closeChildWebWindow();

  setTimeout(() => {
    closeAlarmWindow();
  }, 900);
}

function closeChildWebWindow() {
  if (childWebWindow) {
    try {
      if (!childWebWindow.closed) childWebWindow.close();
    } catch (e) {}
    childWebWindow = null;
  }
}

/**
 * Đóng cửa sổ / tab báo thức một cách an toàn và triệt để
 */
function closeAlarmWindow() {
  stopAllAudio();
  closeChildWebWindow();

  // 1. Thử dùng Chrome Tabs API nếu mở bằng tab
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.getCurrent) {
      chrome.tabs.getCurrent((tab) => {
        if (tab && tab.id) {
          chrome.tabs.remove(tab.id, () => {
            window.close();
          });
          return;
        }
        closeViaWindowApi();
      });
      return;
    }
  } catch (e) {}

  closeViaWindowApi();
}

function closeViaWindowApi() {
  // 2. Thử dùng Chrome Windows API nếu mở bằng cửa sổ popup
  try {
    if (typeof chrome !== 'undefined' && chrome.windows && chrome.windows.getCurrent) {
      chrome.windows.getCurrent((win) => {
        if (win && win.id) {
          chrome.windows.remove(win.id, () => {
            window.close();
          });
        } else {
          window.close();
        }
      });
      return;
    }
  } catch (e) {}

  // 3. Fallback tiêu chuẩn của trình duyệt
  window.close();
}

function stopAllAudio() {
  if (durationIntervalId) {
    clearInterval(durationIntervalId);
    durationIntervalId = null;
  }
  if (websiteRepeatIntervalId) {
    clearInterval(websiteRepeatIntervalId);
    websiteRepeatIntervalId = null;
  }
  if (ttsTimeoutId) {
    clearTimeout(ttsTimeoutId);
    ttsTimeoutId = null;
  }
  const ytIframe = document.getElementById('ytIframe');
  if (ytIframe && (isStopped || isClosing)) {
    try {
      ytIframe.src = 'about:blank';
    } catch (e) {}
  }
  if (typeof stopSpeaking === 'function') stopSpeaking();
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

function startTtsLoop(text, voiceType, speed, authToken) {
  currentRepeat = 1;
  playOneTtsIteration(text, voiceType, speed, authToken);
}

function playOneTtsIteration(text, voiceType, speed, authToken) {
  if (isStopped || isClosing) return;
  updateRepeatDisplay();

  const cleanedText = (text || 'Chào bạn, đã đến giờ hẹn rồi!').trim();
  if (typeof speakTTS === 'function') {
    speakTTS(cleanedText, voiceType, speed || 1, authToken || '', () => {
      onTtsIterationFinished(text, voiceType, speed, authToken);
    });
  }
}

function onTtsIterationFinished(text, voiceType, speed, authToken) {
  if (isStopped || isClosing) return;

  // Kiểm tra nếu đã hoàn thành số lần phát được thiết lập (khi ở chế độ repeat)
  if (playMode === 'repeat' && maxRepeats > 0 && currentRepeat >= maxRepeats) {
    handleAllRepeatsFinished();
    return;
  }

  // Tăng lượt phát và cập nhật đếm ngược còn lại
  currentRepeat++;
  updateRepeatDisplay();

  ttsTimeoutId = setTimeout(() => {
    if (!isStopped && !isClosing) {
      playOneTtsIteration(text, voiceType, speed, authToken);
    }
  }, 1200);
}

/**
 * Lắng nghe trạng thái phát của YouTube qua IFrame API postMessage
 */
function setupYouTubeListener(vid) {
  const iframe = document.getElementById('ytIframe');
  let ytHandshakeDone = false;

  const sendListeningHandshake = () => {
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 1 }), '*');
    } catch (e) {}
  };

  if (iframe) {
    iframe.addEventListener('load', () => {
      sendListeningHandshake();
      let tries = 0;
      const pollId = setInterval(() => {
        if (ytHandshakeDone || isStopped || isClosing || tries >= 20) {
          clearInterval(pollId);
          return;
        }
        tries++;
        sendListeningHandshake();
      }, 450);
    });
  }

  window.addEventListener('message', (event) => {
    if (isStopped || isClosing) return;
    try {
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      if (!data) return;

      if (data.event === 'onReady' || data.event === 'infoDelivery' || data.event === 'initialDelivery') {
        ytHandshakeDone = true;
      }

      if (data.event === 'onReady') {
        sendListeningHandshake();
      }

      let playerState = null;

      if (data.event === 'infoDelivery' && data.info && typeof data.info.playerState !== 'undefined') {
        playerState = data.info.playerState;
      } else if (data.event === 'onStateChange' && typeof data.info !== 'undefined') {
        playerState = data.info;
      }

      // Trạng thái 0 = ENDED (kết thúc video)
      if (playerState === 0) {
        const now = Date.now();
        if (now - lastYtEndTime < 1500) return;
        lastYtEndTime = now;
        onYouTubeVideoEnded(vid);
      }
    } catch (err) {}
  });
}

function onYouTubeVideoEnded(vid) {
  if (isStopped || isClosing) return;

  if (playMode === 'repeat' && maxRepeats > 0 && currentRepeat >= maxRepeats) {
    handleAllRepeatsFinished();
    return;
  }

  currentRepeat++;
  updateRepeatDisplay();

  const iframe = document.getElementById('ytIframe');
  if (iframe && iframe.contentWindow) {
    try {
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'seekTo', args: [0, true] }), '*');
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: '' }), '*');
    } catch (e) {}
  }
}

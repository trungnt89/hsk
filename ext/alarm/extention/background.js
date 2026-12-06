// Service Worker Manifest V3 - Smart Alarm Engine v2.1
const ALARMS_STORAGE_KEY = 'smart_alarms_v2_light';
const ASSISTIVE_STORAGE_KEY = 'assistive_enabled';

async function setupYouTubeRefererRules() {
  if (typeof chrome !== 'undefined' && chrome.declarativeNetRequest && chrome.declarativeNetRequest.updateDynamicRules) {
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: [1001, 1002],
        addRules: [
          {
            id: 1001,
            priority: 2,
            action: {
              type: 'modifyHeaders',
              requestHeaders: [
                { header: 'Referer', operation: 'set', value: 'https://www.youtube.com/' },
                { header: 'Origin', operation: 'set', value: 'https://www.youtube.com' }
              ]
            },
            condition: {
              urlFilter: '||youtube.com',
              resourceTypes: ['sub_frame', 'xmlhttprequest', 'media', 'other']
            }
          },
          {
            id: 1002,
            priority: 2,
            action: {
              type: 'modifyHeaders',
              requestHeaders: [
                { header: 'Referer', operation: 'set', value: 'https://www.youtube-nocookie.com/' },
                { header: 'Origin', operation: 'set', value: 'https://www.youtube-nocookie.com' }
              ]
            },
            condition: {
              urlFilter: '||youtube-nocookie.com',
              resourceTypes: ['sub_frame', 'xmlhttprequest', 'media', 'other']
            }
          }
        ]
      });
    } catch (e) {
      console.warn('[Alarm Extension] dynamic rules setup notice:', e);
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  setupYouTubeRefererRules();
  scheduleAllAlarms();
});

chrome.runtime.onStartup.addListener(() => {
  setupYouTubeRefererRules();
  scheduleAllAlarms();
});

const WEBSITE_COUNTDOWNS_KEY = 'website_tab_countdowns';
const WEBSITE_SECONDS_PER_REPEAT = 10;

async function getWebsiteCountdowns() {
  try {
    const data = await chrome.storage.local.get(WEBSITE_COUNTDOWNS_KEY);
    return data[WEBSITE_COUNTDOWNS_KEY] || {};
  } catch (e) {
    return {};
  }
}

async function setWebsiteCountdown(tabId, info) {
  const map = await getWebsiteCountdowns();
  map[String(tabId)] = info;
  await chrome.storage.local.set({ [WEBSITE_COUNTDOWNS_KEY]: map });
}

async function removeWebsiteCountdown(tabId) {
  const key = String(tabId);
  const map = await getWebsiteCountdowns();
  if (map[key]) {
    delete map[key];
    await chrome.storage.local.set({ [WEBSITE_COUNTDOWNS_KEY]: map });
  }
  if (typeof chrome !== 'undefined' && chrome.alarms) {
    chrome.alarms.clear('close_tab_' + tabId).catch(() => {});
    chrome.alarms.clear('step_tab_' + tabId).catch(() => {});
  }
}

function scheduleCloseTab(tabId, delaySeconds) {
  if (!tabId || !delaySeconds || delaySeconds <= 0) return;
  if (delaySeconds >= 30 && typeof chrome !== 'undefined' && chrome.alarms) {
    chrome.alarms.create('close_tab_' + tabId, { when: Date.now() + delaySeconds * 1000 });
  } else {
    setTimeout(async () => {
      await removeWebsiteCountdown(tabId);
      chrome.tabs.remove(tabId).catch(() => {});
    }, delaySeconds * 1000);
  }
}

function scheduleStepTab(tabId, delaySeconds) {
  if (!tabId || !delaySeconds || delaySeconds <= 0) return;
  if (delaySeconds >= 30 && typeof chrome !== 'undefined' && chrome.alarms) {
    chrome.alarms.create('step_tab_' + tabId, { when: Date.now() + delaySeconds * 1000 });
  } else {
    setTimeout(() => {
      advanceWebsiteRepeatStep(tabId);
    }, delaySeconds * 1000);
  }
}

async function advanceWebsiteRepeatStep(tabId) {
  const map = await getWebsiteCountdowns();
  const state = map[String(tabId)];
  if (!state || state.playMode !== 'repeat' || !state.totalRepeats) return;

  if (state.remainingRepeats <= 1) {
    await removeWebsiteCountdown(tabId);
    chrome.tabs.remove(tabId).catch(() => {});
    return;
  }

  const nextRemaining = state.remainingRepeats - 1;
  const stepSec = state.secondsPerRepeat || WEBSITE_SECONDS_PER_REPEAT;
  const updated = {
    ...state,
    remainingRepeats: nextRemaining,
    stepEndTime: Date.now() + stepSec * 1000
  };
  await setWebsiteCountdown(tabId, updated);
  chrome.tabs.reload(tabId).catch(() => {});
  scheduleStepTab(tabId, stepSec);
}

async function attachWebsiteTabCountdown(tabId, alarmObj, finalUrl) {
  if (!tabId) return;
  const title = (alarmObj && alarmObj.title) ? alarmObj.title : 'Mở Website';
  const isDuration = alarmObj && alarmObj.playMode === 'duration' && Number(alarmObj.playDurationSeconds) > 0;

  if (isDuration) {
    const totalSeconds = Math.max(1, Math.round(Number(alarmObj.playDurationSeconds)));
    await setWebsiteCountdown(tabId, {
      tabId,
      title,
      url: finalUrl,
      playMode: 'duration',
      totalSeconds,
      endTime: Date.now() + totalSeconds * 1000
    });
    scheduleCloseTab(tabId, totalSeconds);
    return;
  }

  const rawRepeat = alarmObj && alarmObj.repeatCount !== undefined ? Number(alarmObj.repeatCount) : 10;
  const totalRepeats = !isNaN(rawRepeat) ? Math.max(0, Math.round(rawRepeat)) : 10;

  if (totalRepeats === 0) {
    await setWebsiteCountdown(tabId, {
      tabId,
      title,
      url: finalUrl,
      playMode: 'repeat',
      totalRepeats: 0,
      remainingRepeats: 0
    });
    return;
  }

  const stepSec = WEBSITE_SECONDS_PER_REPEAT;
  await setWebsiteCountdown(tabId, {
    tabId,
    title,
    url: finalUrl,
    playMode: 'repeat',
    totalRepeats,
    remainingRepeats: totalRepeats,
    secondsPerRepeat: stepSec,
    stepEndTime: Date.now() + stepSec * 1000
  });
  scheduleStepTab(tabId, stepSec);
}

function openWebsiteDirectly(rawUrl, alarmObj = null) {
  let finalUrl = (rawUrl || 'https://vnexpress.net').trim();
  if (!/^https?:\/\//i.test(finalUrl)) {
    finalUrl = 'https://' + finalUrl;
  }

  if (typeof chrome !== 'undefined') {
    if (chrome.windows && chrome.windows.create) {
      chrome.windows.create({
        url: finalUrl,
        type: 'popup',
        focused: true,
        width: 1080,
        height: 740
      }, (win) => {
        if (win && win.tabs && win.tabs[0] && win.tabs[0].id) {
          attachWebsiteTabCountdown(win.tabs[0].id, alarmObj, finalUrl);
        }
      });
    } else if (chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({ url: finalUrl, active: true }, (tab) => {
        if (tab && tab.id) {
          attachWebsiteTabCountdown(tab.id, alarmObj, finalUrl);
        }
      });
    }
  }
}

if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    removeWebsiteCountdown(tabId);
  });
}

async function scheduleAllAlarms() {
  const existing = await chrome.alarms.getAll();
  for (const al of existing) {
    if (!al.name.startsWith('close_tab_') && !al.name.startsWith('step_tab_') && !al.name.startsWith('snooze_')) {
      await chrome.alarms.clear(al.name);
    }
  }
  const data = await chrome.storage.local.get(ALARMS_STORAGE_KEY);
  let alarms = data[ALARMS_STORAGE_KEY] || [];
  
  let hasUpdate = false;
  alarms = alarms.map(a => {
    if (!a.daysOfWeek || !Array.isArray(a.daysOfWeek) || a.daysOfWeek.length === 0) {
      a.daysOfWeek = [0, 1, 2, 3, 4, 5, 6];
      hasUpdate = true;
    }
    return a;
  });
  if (hasUpdate) {
    await chrome.storage.local.set({ [ALARMS_STORAGE_KEY]: alarms });
  }

  const now = new Date();

  alarms.forEach(alarm => {
    if (!alarm.enabled) return;

    const [hours, minutes] = alarm.time.split(':').map(Number);
    const target = new Date();
    target.setHours(hours, minutes, 0, 0);

    if (target.getTime() <= now.getTime()) {
      target.setDate(target.getDate() + 1);
    }

    chrome.alarms.create(alarm.id, {
      when: target.getTime(),
      periodInMinutes: 1440
    });
  });
}

chrome.alarms.onAlarm.addListener(async (alarmInfo) => {
  if (alarmInfo.name.startsWith('close_tab_')) {
    const tabId = parseInt(alarmInfo.name.replace('close_tab_', ''), 10);
    if (!isNaN(tabId)) {
      await removeWebsiteCountdown(tabId);
      if (chrome.tabs && chrome.tabs.remove) {
        chrome.tabs.remove(tabId).catch(() => {});
      }
    }
    return;
  }

  if (alarmInfo.name.startsWith('step_tab_')) {
    const tabId = parseInt(alarmInfo.name.replace('step_tab_', ''), 10);
    if (!isNaN(tabId)) {
      await advanceWebsiteRepeatStep(tabId);
    }
    return;
  }

  if (alarmInfo.name.startsWith('snooze_')) {
    const originalId = alarmInfo.name.replace('snooze_', '');
    const data = await chrome.storage.local.get(ALARMS_STORAGE_KEY);
    const alarms = data[ALARMS_STORAGE_KEY] || [];
    const matched = alarms.find(a => a.id === originalId);
    if (matched && matched.type === 'website' && matched.websiteUrl) {
      openWebsiteDirectly(matched.websiteUrl, matched);
      return;
    }
    openRingTab(originalId, true);
    return;
  }

  const data = await chrome.storage.local.get(ALARMS_STORAGE_KEY);
  const alarms = data[ALARMS_STORAGE_KEY] || [];
  const matched = alarms.find(a => a.id === alarmInfo.name);

  if (matched && matched.enabled) {
    const days = (matched.daysOfWeek && Array.isArray(matched.daysOfWeek) && matched.daysOfWeek.length > 0)
      ? matched.daysOfWeek
      : [0, 1, 2, 3, 4, 5, 6];

    const currentDay = new Date().getDay();
    if (!days.includes(currentDay)) {
      return;
    }

    if (matched.type === 'website' && matched.websiteUrl) {
      openWebsiteDirectly(matched.websiteUrl, matched);
      chrome.notifications.create(alarmInfo.name, {
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: '🌐 ĐÃ MỞ WEBSITE THEO HẸN!',
        message: `${matched.title || 'Mốc báo thức'} (${matched.time})\nĐã mở: ${matched.websiteUrl}`,
        priority: 2
      });
      return;
    }

    let actionNotice = 'Đã đến giờ hẹn!';
    if (matched.type === 'tts') {
      const g = matched.voiceGender === 'male' ? 'Giọng Nam 👨' : 'Giọng Nữ 👩';
      actionNotice = `🗣️ Lời nhắc (${g}): ${matched.ttsText ? matched.ttsText.slice(0, 50) + '...' : ''}`;
    } else {
      actionNotice = `🎬 Phát nhạc/video YouTube`;
    }

    chrome.notifications.create(alarmInfo.name, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: '⏰ BÁO THỨC ĐANG REO!',
      message: `${matched.title || 'Mốc báo thức'} (${matched.time})\n${actionNotice}`,
      priority: 2,
      requireInteraction: true
    });

    openRingTab(matched, false);
  }
});

function openRingTab(alarmOrId, isSnooze = false) {
  let query = '';
  if (alarmOrId && typeof alarmOrId === 'object') {
    const p = new URLSearchParams();
    if (alarmOrId.id) p.set('id', alarmOrId.id);
    if (alarmOrId.type) p.set('type', alarmOrId.type);
    if (alarmOrId.title) p.set('title', alarmOrId.title);
    if (alarmOrId.vid) p.set('vid', alarmOrId.vid);
    if (alarmOrId.youtubeUrl) p.set('youtubeUrl', alarmOrId.youtubeUrl);
    if (alarmOrId.ttsText) p.set('ttsText', alarmOrId.ttsText);
    if (alarmOrId.ttsVoiceType) p.set('ttsVoiceType', alarmOrId.ttsVoiceType);
    if (alarmOrId.voiceGender) p.set('voiceGender', alarmOrId.voiceGender);
    if (alarmOrId.voiceSpeed) p.set('voiceSpeed', String(alarmOrId.voiceSpeed));
    if (alarmOrId.playMode) p.set('playMode', alarmOrId.playMode);
    if (alarmOrId.playDurationSeconds !== undefined) p.set('playDurationSeconds', String(alarmOrId.playDurationSeconds));
    if (alarmOrId.repeatCount !== undefined) p.set('repeatCount', String(alarmOrId.repeatCount));
    if (alarmOrId.loop !== undefined) p.set('loop', String(alarmOrId.loop));
    if (isSnooze) p.set('snooze', '1');
    query = p.toString();
  } else {
    query = `id=${encodeURIComponent(alarmOrId || '')}${isSnooze ? '&snooze=1' : ''}`;
  }

  const ringUrl = chrome.runtime.getURL(`ring.html?${query}`);
  if (typeof chrome !== 'undefined' && chrome.windows && chrome.windows.create) {
    chrome.windows.create({
      url: ringUrl,
      focused: true,
      state: 'fullscreen'
    }).catch(() => {
      chrome.tabs.create({ url: ringUrl, active: true });
    });
  } else {
    chrome.tabs.create({ url: ringUrl, active: true });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'GET_TAB_COUNTDOWN') {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    if (!tabId) {
      sendResponse({ countdown: null });
      return false;
    }
    getWebsiteCountdowns().then(map => {
      sendResponse({ countdown: map[String(tabId)] || null });
    });
    return true;
  }

  if (message.action === 'CLOSE_MY_TAB') {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    if (tabId) {
      removeWebsiteCountdown(tabId).then(() => {
        chrome.tabs.remove(tabId).catch(() => {});
        sendResponse({ success: true });
      });
      return true;
    }
    sendResponse({ success: false });
    return false;
  }

  if (message.action === 'CANCEL_TAB_COUNTDOWN') {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    if (tabId) {
      removeWebsiteCountdown(tabId).then(() => sendResponse({ success: true }));
      return true;
    }
    sendResponse({ success: false });
    return false;
  }

  if (message.action === 'RESCHEDULE_ALARMS') {
    scheduleAllAlarms().then(() => sendResponse({ success: true }));
    return true;
  }

  if (message.action === 'SNOOZE_ALARM') {
    const { alarmId, minutes } = message;
    const when = Date.now() + minutes * 60 * 1000;
    chrome.alarms.create('snooze_' + alarmId, { when });
    sendResponse({ success: true, when });
    return true;
  }

  if (message.action === 'TRIGGER_TEST') {
    chrome.storage.local.get(ALARMS_STORAGE_KEY).then(data => {
      const alarms = data[ALARMS_STORAGE_KEY] || [];
      const matched = message.alarmData || alarms.find(a => a.id === message.alarmId);
      if (matched && matched.type === 'website' && matched.websiteUrl) {
        openWebsiteDirectly(matched.websiteUrl, matched);
        sendResponse({ success: true, openedUrl: matched.websiteUrl });
      } else if (matched) {
        openRingTab(matched, false);
        sendResponse({ success: true });
      } else {
        openRingTab(message.alarmId, false);
        sendResponse({ success: true });
      }
    });
    return true;
  }
});

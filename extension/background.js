import {
  DEFAULT_SETTINGS,
  ENGINE_LABELS,
  defaultCache,
  formatLanguageName,
  translateBatch,
} from "./lib/translator.js";

const MENU_TRANSLATE_PAGE = "ardia-translate-page";
const MENU_TRANSLATE_SELECTION = "ardia-translate-selection";

/** Track per-tab translation state so the context menu & badge stay accurate */
const tabStates = new Map(); // tabId -> { translated: boolean, mode: "replace"|"bilingual", lang: string|null }

async function loadSettings() {
  try {
    const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
    return { ...DEFAULT_SETTINGS, ...stored };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

async function saveSettings(patch) {
  const current = await loadSettings();
  const next = { ...current, ...patch };
  await chrome.storage.local.set(next);
  // Clear cache when engine or model changes so re-translations use the new engine
  if (
    patch.engine !== undefined ||
    patch.hymtModel !== undefined ||
    patch.openaiModel !== undefined ||
    patch.anthropicModel !== undefined ||
    patch.localLlmModel !== undefined
  ) {
    defaultCache.clear();
  }
  return next;
}

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    // Top-level "Translate Page to English" when right-clicking anywhere on a page
    chrome.contextMenus.create({
      id: MENU_TRANSLATE_PAGE,
      title: "Translate Page to English",
      contexts: ["page", "frame", "link", "image"],
    });

    // Shown when text is highlighted
    chrome.contextMenus.create({
      id: MENU_TRANSLATE_SELECTION,
      title: 'Translate "%s" to English',
      contexts: ["selection"],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenus();
});

// Ensure menus exist even if service worker wakes up fresh
setupContextMenus();

function updateTabChrome(tabId, state) {
  if (typeof tabId !== "number" || tabId < 0) return;
  if (state) {
    tabStates.set(tabId, state);
  } else {
    tabStates.delete(tabId);
  }

  const translated = Boolean(state?.translated);
  try {
    chrome.action.setBadgeText({
      tabId,
      text: translated ? "EN" : "",
    });
    if (translated) {
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#2563EB" });
    }
  } catch {
    // Ignore if tab closed
  }

  syncContextMenuTitle(tabId);
}

function syncContextMenuTitle(tabId) {
  const state = tabStates.get(tabId);
  const title = state?.translated ? "Restore Original Page" : "Translate Page to English";
  try {
    chrome.contextMenus.update(MENU_TRANSLATE_PAGE, { title }, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    // Ignore
  }
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  syncContextMenuTitle(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    updateTabChrome(tabId, null);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStates.delete(tabId);
});

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // Content script may not be loaded yet (e.g. tab existed before plugin enabled)
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"],
    });
    return await chrome.tabs.sendMessage(tabId, message);
  }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || typeof tab.id !== "number") return;

  if (info.menuItemId === MENU_TRANSLATE_PAGE) {
    const state = tabStates.get(tab.id);
    const settings = await loadSettings();
    const action = state?.translated ? "restore-page" : "translate-page";
    try {
      await sendToTab(tab.id, {
        type: action,
        mode: settings.bilingualDefault ? "bilingual" : "replace",
      });
    } catch (err) {
      console.error("[ardia-translate] page action failed:", err);
    }
  } else if (info.menuItemId === MENU_TRANSLATE_SELECTION) {
    const text = (info.selectionText || "").trim();
    if (!text) return;
    try {
      await sendToTab(tab.id, {
        type: "translate-selection",
        text,
      });
    } catch (err) {
      console.error("[ardia-translate] selection action failed:", err);
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "translate-batch") {
    (async () => {
      try {
        const settings = await loadSettings();
        const texts = Array.isArray(message.texts) ? message.texts : [];
        const res = await translateBatch(texts, settings);
        sendResponse({
          ok: true,
          translations: res.translations,
          detectedLang: res.detectedLang,
          detectedLangName: res.detectedLang ? formatLanguageName(res.detectedLang) : null,
          engine: res.engine,
          engineLabel: ENGINE_LABELS[res.engine] || res.engine,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return true;
  }

  if (message.type === "tab-state-changed") {
    const tabId = sender?.tab?.id;
    if (typeof tabId === "number") {
      updateTabChrome(tabId, {
        translated: Boolean(message.translated),
        mode: message.mode || "replace",
        lang: message.lang || null,
      });
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "get-settings") {
    loadSettings().then((settings) => sendResponse({ ok: true, settings }));
    return true;
  }

  if (message.type === "save-settings") {
    saveSettings(message.patch || {}).then((settings) =>
      sendResponse({ ok: true, settings }),
    );
    return true;
  }

  if (message.type === "clear-cache") {
    defaultCache.clear();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "popup-action") {
    (async () => {
      try {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!active || typeof active.id !== "number") {
          sendResponse({ ok: false, error: "No active tab." });
          return;
        }
        const resp = await sendToTab(active.id, message.payload);
        sendResponse({ ok: true, result: resp });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return true;
  }

  if (message.type === "get-active-tab-state") {
    (async () => {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      const state = active?.id != null ? tabStates.get(active.id) || null : null;
      sendResponse({ ok: true, state });
    })();
    return true;
  }

  return false;
});

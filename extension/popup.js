const ENGINE_HINTS = {
  google: "Fast, zero-config Google Neural MT across 130+ languages with auto-detection.",
  hymt: "100% private on-device Tencent HY-MT1.5-1.8B (Q6_K) on port 18435. Zero filler, native XML tag preservation, 4-way parallel.",
  deepl: "Publication-grade neural translation with native inline-tag preservation. Keys ending in :fx use DeepL Free.",
  openai: "Context-aware LLM translation. Works with OpenAI, OpenRouter, Groq, or any compatible endpoint.",
  anthropic: "Nuanced literary & technical translation powered by Anthropic Claude.",
  local: "On-device translation using your general local llama-server (e.g. Ardia's Qwen3.5-2B on port 18434).",
};

const $ = (id) => document.getElementById(id);

const fields = [
  "engine",
  "hymtUrl",
  "hymtModel",
  "deeplApiKey",
  "openaiBaseUrl",
  "openaiModel",
  "openaiApiKey",
  "anthropicModel",
  "anthropicApiKey",
  "localLlmUrl",
  "localLlmModel",
  "bilingualDefault",
  "autoTranslateDynamic",
  "showSelectionButton",
];

function setStatus(msg) {
  $("status").textContent = msg;
}

function updateEngineSections(engine) {
  $("engine-hint").textContent = ENGINE_HINTS[engine] || "";
  $("cfg-hymt").classList.toggle("hidden", engine !== "hymt");
  $("cfg-deepl").classList.toggle("hidden", engine !== "deepl");
  $("cfg-openai").classList.toggle("hidden", engine !== "openai");
  $("cfg-anthropic").classList.toggle("hidden", engine !== "anthropic");
  $("cfg-local").classList.toggle("hidden", engine !== "local");
}

async function load() {
  chrome.runtime.sendMessage({ type: "get-settings" }, (res) => {
    if (!res?.ok || !res.settings) return;
    const s = res.settings;
    for (const id of fields) {
      const el = $(id);
      if (!el) continue;
      if (el.type === "checkbox") {
        el.checked = Boolean(s[id]);
      } else if (s[id] !== undefined) {
        el.value = s[id];
      }
    }
    updateEngineSections(s.engine || "google");
  });
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const patch = {};
    for (const id of fields) {
      const el = $(id);
      if (!el) continue;
      patch[id] = el.type === "checkbox" ? el.checked : el.value.trim();
    }
    chrome.runtime.sendMessage({ type: "save-settings", patch }, () => {
      setStatus("Saved");
      setTimeout(() => setStatus("Right-click any page or selection"), 1400);
    });
  }, 180);
}

for (const id of fields) {
  const el = $(id);
  if (!el) continue;
  el.addEventListener("change", () => {
    if (id === "engine") updateEngineSections(el.value);
    scheduleSave();
  });
  if (el.tagName === "INPUT" && el.type !== "checkbox") {
    el.addEventListener("input", scheduleSave);
  }
}

function runPageAction(payload, label) {
  chrome.runtime.sendMessage({ type: "popup-action", payload }, (res) => {
    if (res?.ok) {
      setStatus(label);
      setTimeout(() => window.close(), 220);
    } else {
      setStatus(res?.error || "Open an http(s) page first");
    }
  });
}

$("btn-translate").addEventListener("click", () => {
  runPageAction({ type: "translate-page", mode: "replace" }, "Translating page…");
});

$("btn-bilingual").addEventListener("click", () => {
  runPageAction({ type: "translate-page", mode: "bilingual" }, "Translating (bilingual)…");
});

$("btn-restore").addEventListener("click", () => {
  runPageAction({ type: "restore-page" }, "Restored original");
});

$("btn-clear-cache").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "clear-cache" }, () => {
    setStatus("Translation cache cleared");
    setTimeout(() => setStatus("Right-click any page or selection"), 1500);
  });
});

load();

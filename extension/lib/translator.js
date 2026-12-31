/**
 * Ardia Translate — Multi-Engine Translation Router
 * Supports:
 *   - google     : Google Neural MT (zero-config, 130+ languages, auto-detect, batched)
 *   - deepl      : DeepL API Free/Pro (publication quality, XML tag preservation)
 *   - openai     : OpenAI / OpenRouter / any OpenAI-compatible chat completions API
 *   - anthropic  : Anthropic Claude Messages API
 *   - local      : Local OpenAI-compatible LLM (defaults to Ardia's local llama-server on 127.0.0.1:18434)
 */

export const DEFAULT_SETTINGS = Object.freeze({
  engine: "google",
  targetLang: "en",
  deeplApiKey: "",
  openaiBaseUrl: "https://api.openai.com/v1",
  openaiModel: "gpt-4o-mini",
  openaiApiKey: "",
  anthropicModel: "claude-3-5-haiku-latest",
  anthropicApiKey: "",
  localLlmUrl: "http://127.0.0.1:18434/v1/chat/completions",
  localLlmModel: "ardia-tiny",
  hymtUrl: "http://127.0.0.1:18435/v1/chat/completions",
  hymtModel: "ardia-translate",
  bilingualDefault: false,
  autoTranslateDynamic: true,
  showSelectionButton: false,
});

export const ENGINE_LABELS = Object.freeze({
  google: "Google Neural",
  hymt: "HY-MT 1.8B (Local)",
  deepl: "DeepL",
  openai: "OpenAI / LLM",
  anthropic: "Claude",
  local: "Local LLM",
});

export const LANGUAGE_NAMES = Object.freeze({
  af: "Afrikaans",
  ar: "Arabic",
  bg: "Bulgarian",
  bn: "Bengali",
  ca: "Catalan",
  cs: "Czech",
  da: "Danish",
  de: "German",
  el: "Greek",
  en: "English",
  es: "Spanish",
  et: "Estonian",
  fa: "Persian",
  fi: "Finnish",
  fr: "French",
  he: "Hebrew",
  hi: "Hindi",
  hr: "Croatian",
  hu: "Hungarian",
  id: "Indonesian",
  it: "Italian",
  iw: "Hebrew",
  ja: "Japanese",
  ko: "Korean",
  lt: "Lithuanian",
  lv: "Latvian",
  ms: "Malay",
  nb: "Norwegian",
  nl: "Dutch",
  no: "Norwegian",
  pl: "Polish",
  pt: "Portuguese",
  "pt-br": "Portuguese (Brazil)",
  "pt-pt": "Portuguese",
  ro: "Romanian",
  ru: "Russian",
  sk: "Slovak",
  sl: "Slovenian",
  sr: "Serbian",
  sv: "Swedish",
  th: "Thai",
  tl: "Filipino",
  tr: "Turkish",
  uk: "Ukrainian",
  ur: "Urdu",
  vi: "Vietnamese",
  zh: "Chinese",
  "zh-cn": "Chinese (Simplified)",
  "zh-hans": "Chinese (Simplified)",
  "zh-tw": "Chinese (Traditional)",
  "zh-hant": "Chinese (Traditional)",
});

export function formatLanguageName(code) {
  if (!code || typeof code !== "string") return "Auto";
  const norm = code.trim().toLowerCase().replace("_", "-");
  if (LANGUAGE_NAMES[norm]) return LANGUAGE_NAMES[norm];
  const base = norm.split("-")[0];
  if (LANGUAGE_NAMES[base]) return LANGUAGE_NAMES[base];
  return code.toUpperCase();
}

const USER_AGENT = "OpenAI File Downloader, XaiImageApiFetch/1.0";

/** Simple bounded LRU cache for translated segments */
export class TranslationCache {
  constructor(maxEntries = 4000) {
    this.maxEntries = maxEntries;
    this.map = new Map();
  }

  get(key) {
    if (!this.map.has(key)) return undefined;
    const val = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key, value) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const firstKey = this.map.keys().next().value;
      if (firstKey !== undefined) this.map.delete(firstKey);
    }
    this.map.set(key, value);
  }

  clear() {
    this.map.clear();
  }
}

export const defaultCache = new TranslationCache(4000);

function cacheKeyFor(settings, text) {
  const engine = settings.engine || "google";
  const model =
    engine === "openai"
      ? settings.openaiModel || ""
      : engine === "anthropic"
        ? settings.anthropicModel || ""
        : engine === "local"
          ? settings.localLlmModel || ""
          : engine === "hymt"
            ? settings.hymtModel || ""
            : "";
  const target = (settings.targetLang || "en").toLowerCase();
  return `${engine}|${model}|${target}|${text}`;
}

/**
 * Translate an array of strings into English (or settings.targetLang).
 * Preserves order 1:1 and uses LRU caching for repeated strings.
 *
 * @param {string[]} texts
 * @param {Partial<typeof DEFAULT_SETTINGS>} rawSettings
 * @param {{ fetchImpl?: typeof fetch, cache?: TranslationCache }} [opts]
 * @returns {Promise<{ translations: string[], detectedLang: string | null, engine: string }>}
 */
export async function translateBatch(texts, rawSettings = {}, opts = {}) {
  const settings = { ...DEFAULT_SETTINGS, ...rawSettings };
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const cache = opts.cache === undefined ? defaultCache : opts.cache;
  const engine = settings.engine || "google";

  if (!Array.isArray(texts) || texts.length === 0) {
    return { translations: [], detectedLang: null, engine };
  }

  const results = new Array(texts.length);
  const missingIndices = [];
  const missingTexts = [];
  const langCounts = new Map();

  for (let i = 0; i < texts.length; i++) {
    const raw = typeof texts[i] === "string" ? texts[i] : "";
    if (!raw.trim()) {
      results[i] = raw;
      continue;
    }
    const key = cacheKeyFor(settings, raw);
    const cached = cache ? cache.get(key) : undefined;
    if (cached !== undefined) {
      results[i] = cached.text;
      if (cached.lang) {
        langCounts.set(cached.lang, (langCounts.get(cached.lang) || 0) + 1);
      }
    } else {
      missingIndices.push(i);
      missingTexts.push(raw);
    }
  }

  if (missingTexts.length > 0) {
    let translated;
    let detectedLang = null;

    if (engine === "hymt") {
      ({ translations: translated, detectedLang } = await translateWithHyMt(
        missingTexts,
        settings,
        fetchImpl,
      ));
    } else if (engine === "deepl") {
      ({ translations: translated, detectedLang } = await translateWithDeepL(
        missingTexts,
        settings,
        fetchImpl,
      ));
    } else if (engine === "openai") {
      ({ translations: translated, detectedLang } = await translateWithOpenAI(
        missingTexts,
        {
          url: buildOpenAIChatUrl(settings.openaiBaseUrl),
          model: settings.openaiModel || "gpt-4o-mini",
          apiKey: settings.openaiApiKey,
          targetLang: settings.targetLang || "en",
          maxBatchChars: 6000,
        },
        fetchImpl,
      ));
    } else if (engine === "local") {
      ({ translations: translated, detectedLang } = await translateWithOpenAI(
        missingTexts,
        {
          url: settings.localLlmUrl || DEFAULT_SETTINGS.localLlmUrl,
          model: settings.localLlmModel || DEFAULT_SETTINGS.localLlmModel,
          apiKey: "",
          targetLang: settings.targetLang || "en",
          maxBatchChars: 1400,
          maxBatchItems: 6,
          isLocal: true,
        },
        fetchImpl,
      ));
    } else if (engine === "anthropic") {
      ({ translations: translated, detectedLang } = await translateWithAnthropic(
        missingTexts,
        settings,
        fetchImpl,
      ));
    } else {
      ({ translations: translated, detectedLang } = await translateWithGoogle(
        missingTexts,
        settings,
        fetchImpl,
      ));
    }

    for (let j = 0; j < missingIndices.length; j++) {
      const idx = missingIndices[j];
      const out = typeof translated[j] === "string" ? translated[j] : missingTexts[j];
      results[idx] = out;
      if (cache) {
        cache.set(cacheKeyFor(settings, missingTexts[j]), {
          text: out,
          lang: detectedLang,
        });
      }
    }
    if (detectedLang) {
      langCounts.set(detectedLang, (langCounts.get(detectedLang) || 0) + missingTexts.length);
    }
  }

  let topLang = null;
  let topCount = 0;
  for (const [lang, count] of langCounts.entries()) {
    if (count > topCount) {
      topLang = lang;
      topCount = count;
    }
  }

  return { translations: results, detectedLang: topLang, engine };
}

/* ============================================================================
 * 1. Google Neural MT (zero-config, 130+ languages, native multi-q batching)
 * ========================================================================== */

async function translateWithGoogle(texts, settings, fetchImpl) {
  const tl = (settings.targetLang || "en").toLowerCase();
  const chunks = chunkTexts(texts, 3500, 20);
  const allTranslations = [];
  const langCounts = new Map();

  for (const chunk of chunks) {
    try {
      const res = await googleTranslateBatchEndpoint(chunk, tl, fetchImpl);
      for (let i = 0; i < chunk.length; i++) {
        allTranslations.push(res.translations[i] ?? chunk[i]);
      }
      if (res.detectedLang) {
        langCounts.set(res.detectedLang, (langCounts.get(res.detectedLang) || 0) + chunk.length);
      }
    } catch {
      // Fallback: translate_a/single per item (concurrency 4)
      const fallback = await mapWithConcurrency(chunk, 4, async (item) =>
        googleTranslateSingleEndpoint(item, tl, fetchImpl),
      );
      for (let i = 0; i < chunk.length; i++) {
        allTranslations.push(fallback[i].text ?? chunk[i]);
        if (fallback[i].lang) {
          langCounts.set(fallback[i].lang, (langCounts.get(fallback[i].lang) || 0) + 1);
        }
      }
    }
  }

  return {
    translations: allTranslations,
    detectedLang: pickMostCommon(langCounts),
  };
}

async function googleTranslateBatchEndpoint(chunk, tl, fetchImpl) {
  const params = new URLSearchParams();
  params.set("client", "dict-chrome-ex");
  params.set("sl", "auto");
  params.set("tl", tl);
  for (const t of chunk) {
    params.append("q", t);
  }

  const res = await fetchImpl("https://translate.googleapis.com/translate_a/t", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      "User-Agent": USER_AGENT,
    },
    body: params.toString(),
  });

  if (!res.ok) {
    throw new Error(`Google Translate HTTP ${res.status}`);
  }

  const data = await res.json();
  // Response formats from translate_a/t:
  // - Multiple items: [[translated, detectedLang], ...]
  // - Single item:    [[translated, detectedLang]] OR [translated, detectedLang] OR { sentences: [...] }
  const translations = [];
  const langCounts = new Map();

  if (Array.isArray(data)) {
    if (chunk.length === 1 && typeof data[0] === "string") {
      translations.push(data[0]);
      if (typeof data[1] === "string") langCounts.set(data[1], 1);
    } else if (data.length === chunk.length) {
      for (let i = 0; i < data.length; i++) {
        const entry = data[i];
        if (Array.isArray(entry) && typeof entry[0] === "string") {
          translations.push(entry[0]);
          if (typeof entry[1] === "string") {
            langCounts.set(entry[1], (langCounts.get(entry[1]) || 0) + 1);
          }
        } else if (typeof entry === "string") {
          translations.push(entry);
        } else {
          translations.push(chunk[i]);
        }
      }
    } else {
      throw new Error("Unexpected Google batch response shape");
    }
  } else {
    throw new Error("Non-array Google batch response");
  }

  return {
    translations,
    detectedLang: pickMostCommon(langCounts),
  };
}

async function googleTranslateSingleEndpoint(text, tl, fetchImpl) {
  const url =
    `https://translate.googleapis.com/translate_a/single` +
    `?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;

  const res = await fetchImpl(url, {
    method: "GET",
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Google single Translate HTTP ${res.status}`);
  }
  const data = await res.json();
  let out = "";
  if (Array.isArray(data) && Array.isArray(data[0])) {
    for (const seg of data[0]) {
      if (Array.isArray(seg) && typeof seg[0] === "string") {
        out += seg[0];
      }
    }
  }
  const lang = typeof data?.[2] === "string" ? data[2] : null;
  return { text: out || text, lang };
}

/* ============================================================================
 * 1b. Local Tencent HY-MT1.5-1.8B (per-segment parallel, official prompt)
 * ========================================================================== */

async function translateWithHyMt(texts, settings, fetchImpl) {
  const url = (settings.hymtUrl || DEFAULT_SETTINGS.hymtUrl).trim();
  const model = (settings.hymtModel || DEFAULT_SETTINGS.hymtModel).trim();

  const translations = await mapWithConcurrency(texts, 4, async (segment) => {
    const prompt = `Translate the following segment into English, without additional explanation.\n${segment}`;
    const maxTokens = Math.max(96, Math.min(2048, Math.ceil(segment.length * 3.5)));

    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        top_p: 0.85,
        max_tokens: maxTokens,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `Local HY-MT HTTP ${res.status}${body ? `: ${body.slice(0, 140)}` : " (is ardia-translate-llm running on 127.0.0.1:18435?)"}`,
      );
    }

    const data = await res.json();
    const out = stripFences(data?.choices?.[0]?.message?.content || "").trim();
    return out || segment;
  });

  return { translations, detectedLang: null };
}

/* ============================================================================
 * 2. DeepL API (Free & Pro, native XML tag_handling)
 * ========================================================================== */

async function translateWithDeepL(texts, settings, fetchImpl) {
  const apiKey = (settings.deeplApiKey || "").trim();
  if (!apiKey) {
    throw new Error("DeepL API key is not set. Open Ardia Translate settings to add your key.");
  }
  const isFree = apiKey.endsWith(":fx");
  const endpoint = isFree
    ? "https://api-free.deepl.com/v2/translate"
    : "https://api.deepl.com/v2/translate";

  const chunks = chunkTexts(texts, 8000, 30);
  const allTranslations = [];
  const langCounts = new Map();

  for (const chunk of chunks) {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `DeepL-Auth-Key ${apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify({
        text: chunk,
        target_lang: "EN-US",
        tag_handling: "xml",
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`DeepL HTTP ${res.status}${body ? `: ${body.slice(0, 140)}` : ""}`);
    }

    const data = await res.json();
    const items = Array.isArray(data?.translations) ? data.translations : [];
    for (let i = 0; i < chunk.length; i++) {
      const item = items[i];
      allTranslations.push(typeof item?.text === "string" ? item.text : chunk[i]);
      const lang = item?.detected_source_language?.toLowerCase();
      if (lang) langCounts.set(lang, (langCounts.get(lang) || 0) + 1);
    }
  }

  return {
    translations: allTranslations,
    detectedLang: pickMostCommon(langCounts),
  };
}

/* ============================================================================
 * 3. OpenAI-Compatible & Local LLM Translation
 * ========================================================================== */

function buildOpenAIChatUrl(baseUrl) {
  const clean = (baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

const LLM_SYSTEM_PROMPT =
  "You are a professional human translator. Translate every string in the user's JSON array into natural, fluent, publication-quality English. " +
  "Preserve meaning, nuance, tone, formatting, and technical terminology accurately. " +
  "If a string contains inline XML-like markers such as <t0>...</t0> or <t1>...</t1>, keep every marker tag intact around the corresponding translated phrase. " +
  "If a string is already in English, keep it natural and unchanged. " +
  "Respond with ONLY a valid JSON array of translated strings of the exact same length and order as the input array. Do not include markdown fences or explanations.";

async function translateWithOpenAI(texts, cfg, fetchImpl) {
  if (!cfg.isLocal && !(cfg.apiKey || "").trim()) {
    throw new Error("OpenAI / LLM API key is not set. Open Ardia Translate settings to add your key.");
  }

  const chunks = chunkTexts(texts, cfg.maxBatchChars || 5000, cfg.maxBatchItems || 16);
  const allTranslations = [];

  for (const chunk of chunks) {
    const headers = {
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
    };
    if (cfg.apiKey && cfg.apiKey.trim()) {
      headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
    }

    if (chunk.length === 1) {
      const res = await fetchImpl(cfg.url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.15,
          messages: [
            {
              role: "system",
              content:
                "You are a professional human translator. Translate the user's text into natural, fluent, publication-quality English. Preserve any inline <t0>...</t0> tags intact around the corresponding translated phrases. Output ONLY the English translation with no quotes, markdown, or commentary.",
            },
            { role: "user", content: chunk[0] },
          ],
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`LLM HTTP ${res.status}${body ? `: ${body.slice(0, 140)}` : ""}`);
      }
      const data = await res.json();
      const content = stripFences(data?.choices?.[0]?.message?.content || "").trim();
      allTranslations.push(content || chunk[0]);
      continue;
    }

    const res = await fetchImpl(cfg.url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.15,
        messages: [
          { role: "system", content: LLM_SYSTEM_PROMPT },
          { role: "user", content: JSON.stringify(chunk) },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`LLM HTTP ${res.status}${body ? `: ${body.slice(0, 140)}` : ""}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || "";
    const parsed = parseJsonStringArray(content, chunk.length);

    if (parsed) {
      allTranslations.push(...parsed);
    } else {
      // Graceful fallback: translate items individually if a small model broke JSON array length
      for (const single of chunk) {
        try {
          const singleRes = await fetchImpl(cfg.url, {
            method: "POST",
            headers,
            body: JSON.stringify({
              model: cfg.model,
              temperature: 0.15,
              messages: [
                {
                  role: "system",
                  content:
                    "Translate the following text into natural, fluent English. Preserve any <t0>...</t0> tags. Output ONLY the translation.",
                },
                { role: "user", content: single },
              ],
            }),
          });
          if (singleRes.ok) {
            const sd = await singleRes.json();
            const txt = stripFences(sd?.choices?.[0]?.message?.content || "").trim();
            allTranslations.push(txt || single);
          } else {
            allTranslations.push(single);
          }
        } catch {
          allTranslations.push(single);
        }
      }
    }
  }

  return { translations: allTranslations, detectedLang: null };
}

/* ============================================================================
 * 4. Anthropic Claude Messages API
 * ========================================================================== */

async function translateWithAnthropic(texts, settings, fetchImpl) {
  const apiKey = (settings.anthropicApiKey || "").trim();
  if (!apiKey) {
    throw new Error("Anthropic API key is not set. Open Ardia Translate settings to add your key.");
  }

  const chunks = chunkTexts(texts, 6000, 18);
  const allTranslations = [];

  for (const chunk of chunks) {
    const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify({
        model: settings.anthropicModel || DEFAULT_SETTINGS.anthropicModel,
        max_tokens: 4096,
        temperature: 0.15,
        system: LLM_SYSTEM_PROMPT,
        messages: [{ role: "user", content: JSON.stringify(chunk) }],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Anthropic HTTP ${res.status}${body ? `: ${body.slice(0, 140)}` : ""}`);
    }

    const data = await res.json();
    const content = Array.isArray(data?.content)
      ? data.content.map((b) => (b?.type === "text" ? b.text : "")).join("")
      : "";
    const parsed = parseJsonStringArray(content, chunk.length);
    if (parsed) {
      allTranslations.push(...parsed);
    } else if (chunk.length === 1) {
      allTranslations.push(stripFences(content).trim() || chunk[0]);
    } else {
      throw new Error("Claude returned an unexpected translation array format.");
    }
  }

  return { translations: allTranslations, detectedLang: null };
}

/* ============================================================================
 * Helpers
 * ========================================================================== */

export function chunkTexts(texts, maxChars = 3500, maxItems = 20) {
  const chunks = [];
  let current = [];
  let currentChars = 0;

  for (const t of texts) {
    const len = (t || "").length;
    if (current.length > 0 && (current.length >= maxItems || currentChars + len > maxChars)) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(t);
    currentChars += len;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export function stripFences(raw) {
  const s = (raw || "").trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
  return m ? m[1].trim() : s;
}

export function parseJsonStringArray(raw, expectedLength) {
  const cleaned = stripFences(raw);
  const candidates = [cleaned];
  const firstBracket = cleaned.indexOf("[");
  const lastBracket = cleaned.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    candidates.push(cleaned.slice(firstBracket, lastBracket + 1));
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (
        Array.isArray(parsed) &&
        parsed.length === expectedLength &&
        parsed.every((x) => typeof x === "string")
      ) {
        return parsed;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

function pickMostCommon(counts) {
  let best = null;
  let bestCount = 0;
  for (const [k, v] of counts.entries()) {
    if (v > bestCount) {
      best = k;
      bestCount = v;
    }
  }
  return best;
}

async function mapWithConcurrency(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

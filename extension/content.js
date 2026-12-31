(() => {
  if (window.__ardiaTranslateLoaded) return;
  window.__ardiaTranslateLoaded = true;

  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "TEXTAREA",
    "INPUT",
    "SELECT",
    "OPTION",
    "CODE",
    "PRE",
    "KBD",
    "SAMP",
    "VAR",
    "SVG",
    "MATH",
    "CANVAS",
    "IFRAME",
    "VIDEO",
    "AUDIO",
    "OBJECT",
    "EMBED",
    "HEAD",
    "TITLE",
    "META",
    "LINK",
  ]);

  const INLINE_TAGS = new Set([
    "A",
    "ABBR",
    "B",
    "BDI",
    "BDO",
    "CITE",
    "DATA",
    "DEL",
    "DFN",
    "EM",
    "I",
    "INS",
    "MARK",
    "Q",
    "S",
    "SMALL",
    "SPAN",
    "STRONG",
    "SUB",
    "SUP",
    "TIME",
    "U",
    "WBR",
    "FONT",
  ]);

  const BLOCK_TAGS = new Set([
    "P",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "LI",
    "TD",
    "TH",
    "BLOCKQUOTE",
    "FIGCAPTION",
    "DT",
    "DD",
    "SUMMARY",
    "LABEL",
    "BUTTON",
    "CAPTION",
    "LEGEND",
    "ADDRESS",
    "DIV",
    "ARTICLE",
    "SECTION",
    "HEADER",
    "FOOTER",
    "ASIDE",
    "MAIN",
    "NAV",
  ]);

  // Translation state for the current document
  const state = {
    translated: false,
    translating: false,
    mode: "replace", // "replace" | "bilingual"
    detectedLangName: null,
    engineLabel: null,
    runId: 0,
    originalTitle: null,
    originalTextNodes: new Map(), // Text -> string
    translatedTextNodes: new WeakSet(),
    bilingualBlocks: new WeakSet(),
    observer: null,
    mutationTimer: null,
    pendingRoots: new Set(),
    settings: {
      autoTranslateDynamic: true,
      showSelectionButton: false,
      bilingualDefault: false,
    },
  };

  // Load initial content settings
  chrome.runtime.sendMessage({ type: "get-settings" }, (res) => {
    void chrome.runtime.lastError;
    if (res?.ok && res.settings) {
      state.settings = { ...state.settings, ...res.settings };
    }
  });

  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== "local") return;
    for (const key of ["autoTranslateDynamic", "showSelectionButton", "bilingualDefault"]) {
      if (changes[key]) {
        state.settings[key] = changes[key].newValue;
      }
    }
  });

  /* ==========================================================================
   * Shadow DOM UI Host (Selection Popover + Page Status Pill + Mini Button)
   * ======================================================================== */

  let uiHost = null;
  let shadow = null;
  let popoverEl = null;
  let pillEl = null;
  let miniBtnEl = null;
  let lastSelectionRect = null;
  let lastSelectionText = "";

  function ensureShadowUI() {
    if (shadow) return shadow;
    uiHost = document.createElement("div");
    uiHost.id = "ardia-translate-host";
    uiHost.setAttribute("translate", "no");
    uiHost.className = "notranslate";
    uiHost.style.cssText =
      "position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    shadow = uiHost.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", system-ui, sans-serif;
        color-scheme: light dark;
      }
      * { box-sizing: border-box; }

      .at-card {
        pointer-events: auto;
        position: fixed;
        width: min(390px, calc(100vw - 24px));
        max-height: min(360px, calc(100vh - 32px));
        display: flex;
        flex-direction: column;
        border-radius: 14px;
        background: rgba(255, 255, 255, 0.94);
        color: #111827;
        border: 1px solid rgba(15, 23, 42, 0.12);
        box-shadow: 0 18px 48px rgba(15, 23, 42, 0.18), 0 2px 8px rgba(15, 23, 42, 0.08);
        backdrop-filter: blur(20px) saturate(1.4);
        -webkit-backdrop-filter: blur(20px) saturate(1.4);
        overflow: hidden;
        animation: atFadeIn 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
      }

      @media (prefers-color-scheme: dark) {
        .at-card {
          background: rgba(24, 24, 27, 0.93);
          color: #f4f4f5;
          border-color: rgba(255, 255, 255, 0.12);
          box-shadow: 0 20px 52px rgba(0, 0, 0, 0.52), 0 2px 10px rgba(0, 0, 0, 0.32);
        }
      }

      .at-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 12px;
        border-bottom: 1px solid rgba(127, 127, 127, 0.16);
        font-size: 12px;
        font-weight: 600;
      }

      .at-header-left {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
      }

      .at-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #2563eb;
        flex-shrink: 0;
      }

      .at-lang {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .at-badge {
        font-size: 10.5px;
        font-weight: 500;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(37, 99, 235, 0.12);
        color: #2563eb;
        flex-shrink: 0;
      }

      @media (prefers-color-scheme: dark) {
        .at-badge {
          background: rgba(96, 165, 250, 0.18);
          color: #93c5fd;
        }
      }

      .at-close {
        appearance: none;
        border: none;
        background: transparent;
        color: inherit;
        opacity: 0.6;
        cursor: pointer;
        width: 24px;
        height: 24px;
        border-radius: 6px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 16px;
        line-height: 1;
      }
      .at-close:hover { opacity: 1; background: rgba(127, 127, 127, 0.16); }

      .at-body {
        padding: 12px 14px;
        overflow-y: auto;
        font-size: 14px;
        line-height: 1.55;
        user-select: text;
        -webkit-user-select: text;
        white-space: pre-wrap;
        word-break: break-word;
      }

      .at-error {
        color: #dc2626;
        font-size: 13px;
      }
      @media (prefers-color-scheme: dark) {
        .at-error { color: #f87171; }
      }

      .at-loading {
        display: flex;
        align-items: center;
        gap: 9px;
        opacity: 0.78;
        font-size: 13px;
      }

      .at-spinner {
        width: 14px;
        height: 14px;
        border-radius: 50%;
        border: 2px solid rgba(37, 99, 235, 0.25);
        border-top-color: #2563eb;
        animation: atSpin 0.7s linear infinite;
        flex-shrink: 0;
      }

      .at-footer {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 6px;
        padding: 8px 12px;
        border-top: 1px solid rgba(127, 127, 127, 0.14);
      }

      .at-btn {
        appearance: none;
        border: 1px solid rgba(127, 127, 127, 0.24);
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 12px;
        font-weight: 500;
        padding: 5px 10px;
        border-radius: 8px;
        cursor: pointer;
        transition: background 120ms ease, border-color 120ms ease;
      }
      .at-btn:hover { background: rgba(127, 127, 127, 0.14); }
      .at-btn.primary {
        background: #2563eb;
        border-color: #2563eb;
        color: #ffffff;
      }
      .at-btn.primary:hover { background: #1d4ed8; }

      /* Floating Page Status Pill */
      .at-pill {
        pointer-events: auto;
        position: fixed;
        top: 14px;
        right: 16px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 7px 10px 7px 12px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.92);
        color: #111827;
        border: 1px solid rgba(15, 23, 42, 0.12);
        box-shadow: 0 10px 30px rgba(15, 23, 42, 0.16);
        backdrop-filter: blur(18px) saturate(1.4);
        -webkit-backdrop-filter: blur(18px) saturate(1.4);
        font-size: 12.5px;
        font-weight: 500;
        animation: atFadeIn 140ms ease;
      }

      @media (prefers-color-scheme: dark) {
        .at-pill {
          background: rgba(24, 24, 27, 0.92);
          color: #f4f4f5;
          border-color: rgba(255, 255, 255, 0.14);
          box-shadow: 0 12px 34px rgba(0, 0, 0, 0.48);
        }
      }

      .at-pill-btn {
        appearance: none;
        border: 1px solid rgba(127, 127, 127, 0.24);
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 500;
        padding: 3px 8px;
        border-radius: 999px;
        cursor: pointer;
      }
      .at-pill-btn:hover { background: rgba(127, 127, 127, 0.16); }
      .at-pill-btn.active {
        background: rgba(37, 99, 235, 0.16);
        border-color: rgba(37, 99, 235, 0.4);
        color: #2563eb;
      }
      @media (prefers-color-scheme: dark) {
        .at-pill-btn.active { color: #93c5fd; }
      }

      /* Optional Mini Selection Button */
      .at-mini-btn {
        pointer-events: auto;
        position: fixed;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 5px 9px;
        border-radius: 999px;
        background: #2563eb;
        color: #ffffff;
        border: none;
        box-shadow: 0 6px 18px rgba(37, 99, 235, 0.35);
        font-family: inherit;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        animation: atFadeIn 110ms ease;
      }
      .at-mini-btn:hover { background: #1d4ed8; }

      @keyframes atSpin {
        to { transform: rotate(360deg); }
      }
      @keyframes atFadeIn {
        from { opacity: 0; transform: translateY(-4px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
    `;
    shadow.appendChild(style);
    document.documentElement.appendChild(uiHost);
    return shadow;
  }

  function injectBilingualStyle() {
    if (document.getElementById("ardia-translate-bilingual-css")) return;
    const style = document.createElement("style");
    style.id = "ardia-translate-bilingual-css";
    style.textContent = `
      .ardia-tr-bilingual {
        display: block;
        margin-top: 0.3em;
        padding-left: 0.65em;
        border-left: 2.5px solid rgba(37, 99, 235, 0.55);
        color: inherit;
        opacity: 0.92;
        font-size: 0.96em;
        line-height: 1.5;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function hidePopover() {
    if (popoverEl) {
      popoverEl.remove();
      popoverEl = null;
    }
  }

  function hideMiniBtn() {
    if (miniBtnEl) {
      miniBtnEl.remove();
      miniBtnEl = null;
    }
  }

  function hidePill() {
    if (pillEl) {
      pillEl.remove();
      pillEl = null;
    }
  }

  function renderPill({ text, spinning = false, showControls = false, error = false }) {
    const root = ensureShadowUI();
    hidePill();
    pillEl = document.createElement("div");
    pillEl.className = "at-pill";

    if (spinning) {
      const sp = document.createElement("span");
      sp.className = "at-spinner";
      pillEl.appendChild(sp);
    } else {
      const dot = document.createElement("span");
      dot.className = "at-dot";
      if (error) dot.style.background = "#dc2626";
      pillEl.appendChild(dot);
    }

    const label = document.createElement("span");
    label.textContent = text;
    pillEl.appendChild(label);

    if (showControls) {
      const modeBtn = document.createElement("button");
      modeBtn.className = "at-pill-btn";
      modeBtn.textContent = state.mode === "bilingual" ? "Replace" : "Bilingual";
      modeBtn.addEventListener("click", () => {
        const nextMode = state.mode === "bilingual" ? "replace" : "bilingual";
        translatePage(nextMode);
      });
      pillEl.appendChild(modeBtn);

      const origBtn = document.createElement("button");
      origBtn.className = "at-pill-btn";
      origBtn.textContent = "Original";
      origBtn.addEventListener("click", () => restorePage());
      pillEl.appendChild(origBtn);
    }

    const closeBtn = document.createElement("button");
    closeBtn.className = "at-close";
    closeBtn.textContent = "×";
    closeBtn.title = "Hide status bar";
    closeBtn.addEventListener("click", () => hidePill());
    pillEl.appendChild(closeBtn);

    root.appendChild(pillEl);
  }

  function positionCardNearRect(card, rect) {
    const margin = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = Math.min(390, vw - 24);
    let left = rect ? rect.left : (vw - cw) / 2;
    let top = rect ? rect.bottom + 10 : Math.max(24, vh * 0.18);

    if (left + cw + margin > vw) left = vw - cw - margin;
    if (left < margin) left = margin;

    // Measure after mount to flip above selection if overflowing bottom
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;

    requestAnimationFrame(() => {
      if (!card.isConnected) return;
      const box = card.getBoundingClientRect();
      if (box.bottom + margin > vh && rect && rect.top - box.height - 10 > margin) {
        card.style.top = `${Math.round(rect.top - box.height - 10)}px`;
      } else if (box.bottom + margin > vh) {
        card.style.top = `${Math.max(margin, vh - box.height - margin)}px`;
      }
    });
  }

  async function showSelectionPopover(sourceText) {
    const text = (sourceText || getSelectedText()).trim();
    if (!text) return;

    hideMiniBtn();
    const rect = getSelectionRect() || lastSelectionRect;
    const root = ensureShadowUI();
    hidePopover();

    popoverEl = document.createElement("div");
    popoverEl.className = "at-card";

    const header = document.createElement("div");
    header.className = "at-header";

    const headerLeft = document.createElement("div");
    headerLeft.className = "at-header-left";
    const dot = document.createElement("span");
    dot.className = "at-dot";
    const langSpan = document.createElement("span");
    langSpan.className = "at-lang";
    langSpan.textContent = "Translating to English…";
    const badge = document.createElement("span");
    badge.className = "at-badge";
    badge.style.display = "none";
    headerLeft.append(dot, langSpan, badge);

    const closeBtn = document.createElement("button");
    closeBtn.className = "at-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", hidePopover);
    header.append(headerLeft, closeBtn);

    const body = document.createElement("div");
    body.className = "at-body";
    body.innerHTML =
      '<div class="at-loading"><span class="at-spinner"></span><span>Translating selection…</span></div>';

    const footer = document.createElement("div");
    footer.className = "at-footer";
    footer.style.display = "none";

    const copyBtn = document.createElement("button");
    copyBtn.className = "at-btn primary";
    copyBtn.textContent = "Copy";

    footer.appendChild(copyBtn);
    popoverEl.append(header, body, footer);
    root.appendChild(popoverEl);
    positionCardNearRect(popoverEl, rect);

    try {
      const resp = await sendTranslateBatch([text]);
      if (!popoverEl || !popoverEl.isConnected) return;
      const translated = resp.translations[0] || text;
      langSpan.textContent = resp.detectedLangName
        ? `${resp.detectedLangName} → English`
        : "Translated to English";
      if (resp.engineLabel) {
        badge.textContent = resp.engineLabel;
        badge.style.display = "";
      }
      body.textContent = translated;
      footer.style.display = "flex";
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(translated);
          copyBtn.textContent = "Copied!";
          setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = "Copy";
          }, 1200);
        } catch {
          copyBtn.textContent = "Copy failed";
        }
      });
    } catch (err) {
      if (!popoverEl || !popoverEl.isConnected) return;
      langSpan.textContent = "Translation Error";
      dot.style.background = "#dc2626";
      body.innerHTML = "";
      const errDiv = document.createElement("div");
      errDiv.className = "at-error";
      errDiv.textContent = err instanceof Error ? err.message : String(err);
      body.appendChild(errDiv);
    }
  }

  function getSelectedText() {
    const sel = window.getSelection();
    return sel ? sel.toString() : "";
  }

  function getSelectionRect() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;
    return rect;
  }

  // Track selection rect & optional mini button
  document.addEventListener("mouseup", (e) => {
    if (uiHost && e.composedPath().includes(uiHost)) return;
    setTimeout(() => {
      const text = getSelectedText().trim();
      const rect = getSelectionRect();
      if (text && rect) {
        lastSelectionText = text;
        lastSelectionRect = rect;
        if (state.settings.showSelectionButton && text.length >= 2) {
          showMiniSelectionButton(rect, text);
        }
      } else {
        hideMiniBtn();
      }
    }, 10);
  });

  document.addEventListener("mousedown", (e) => {
    if (uiHost && e.composedPath().includes(uiHost)) return;
    hidePopover();
    hideMiniBtn();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hidePopover();
      hideMiniBtn();
    }
  });

  function showMiniSelectionButton(rect, text) {
    const root = ensureShadowUI();
    hideMiniBtn();
    miniBtnEl = document.createElement("button");
    miniBtnEl.className = "at-mini-btn";
    miniBtnEl.textContent = "Translate";
    const left = Math.min(window.innerWidth - 100, Math.max(8, rect.right - 68));
    const top = Math.max(8, rect.top - 34);
    miniBtnEl.style.left = `${Math.round(left)}px`;
    miniBtnEl.style.top = `${Math.round(top)}px`;
    miniBtnEl.addEventListener("mousedown", (ev) => ev.stopPropagation());
    miniBtnEl.addEventListener("click", (ev) => {
      ev.stopPropagation();
      showSelectionPopover(text);
    });
    root.appendChild(miniBtnEl);
  }

  /* ==========================================================================
   * Full-Page DOM Translation Engine
   * ======================================================================== */

  function isSkippableElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.id === "ardia-translate-host") return true;
    if (el.classList?.contains("notranslate") || el.classList?.contains("ardia-tr-bilingual")) {
      return true;
    }
    if (el.getAttribute("translate") === "no") return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function isTranslatableText(str) {
    const t = str.trim();
    if (!t) return false;
    // Skip pure numbers, punctuation, symbols, and URLs
    if (/^[\d\s.,:%$€£¥₹+\-*/=<>()[\]{}|\\/_~^@#!?&'"`·•—–…]+$/.test(t)) return false;
    if (/^https?:\/\/\S+$/i.test(t)) return false;
    // Single ASCII character (e.g. "x", "1", "a") is rarely meaningful alone; allow single CJK/non-ASCII chars
    if (t.length === 1 && /^[\x00-\x7f]$/.test(t)) return false;
    return true;
  }

  function isVisibleElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === "none" || style.visibility === "hidden") return false;
    return true;
  }

  /**
   * Collect translatable blocks (each containing 1+ Text nodes that belong to a
   * coherent sentence/paragraph) under `root`.
   */
  function collectBlocks(root) {
    const blocks = [];
    const visitedNodes = new Set();

    function hasBlockChild(el) {
      for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
        if (!INLINE_TAGS.has(c.tagName) && !SKIP_TAGS.has(c.tagName)) {
          return true;
        }
      }
      return false;
    }

    function collectInlineTextNodes(el, out) {
      for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === Node.TEXT_NODE) {
          if (!visitedNodes.has(n) && !state.translatedTextNodes.has(n) && isTranslatableText(n.nodeValue || "")) {
            out.push(n);
          }
        } else if (n.nodeType === Node.ELEMENT_NODE) {
          if (isSkippableElement(n)) continue;
          if (INLINE_TAGS.has(n.tagName)) {
            collectInlineTextNodes(n, out);
          }
        }
      }
    }

    function walk(node) {
      if (!node) return;
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (isSkippableElement(node)) return;
        if (!isVisibleElement(node)) return;

        // If this is a leaf block (contains no nested block elements), group its inline text nodes together!
        if (BLOCK_TAGS.has(node.tagName) && !hasBlockChild(node)) {
          const textNodes = [];
          collectInlineTextNodes(node, textNodes);
          if (textNodes.length > 0) {
            textNodes.forEach((tn) => visitedNodes.add(tn));
            blocks.push({ element: node, textNodes });
          }
          return;
        }

        // Otherwise recurse into children; any direct text nodes become their own mini-block
        let directBuffer = [];
        const flushDirect = () => {
          if (directBuffer.length > 0) {
            directBuffer.forEach((tn) => visitedNodes.add(tn));
            blocks.push({ element: node, textNodes: directBuffer, isDirectFragment: true });
            directBuffer = [];
          }
        };

        for (let c = node.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === Node.TEXT_NODE) {
            if (!visitedNodes.has(c) && !state.translatedTextNodes.has(c) && isTranslatableText(c.nodeValue || "")) {
              directBuffer.push(c);
            }
          } else if (c.nodeType === Node.ELEMENT_NODE) {
            if (INLINE_TAGS.has(c.tagName) && !isSkippableElement(c) && !hasBlockChild(c)) {
              collectInlineTextNodes(c, directBuffer);
            } else {
              flushDirect();
              walk(c);
            }
          }
        }
        flushDirect();
      }
    }

    walk(root);
    return blocks;
  }

  function prioritizeByViewport(blocks) {
    const vh = window.innerHeight || 900;
    const scored = blocks.map((b, idx) => {
      let priority = 2;
      try {
        const rect = b.element.getBoundingClientRect();
        if (rect.bottom >= -100 && rect.top <= vh + 250) {
          priority = 0; // In or immediately near viewport
        } else if (rect.top > vh + 250 && rect.top <= vh * 2.5) {
          priority = 1; // Just below fold
        }
      } catch {
        priority = 2;
      }
      return { b, priority, idx };
    });
    scored.sort((a, b) => a.priority - b.priority || a.idx - b.idx);
    return scored.map((s) => s.b);
  }

  /**
   * Build a tagged string for a multi-node block: `<t0>...</t0><t1>...</t1>`
   * so translators keep full-sentence grammar while preserving exact DOM nodes.
   */
  function encodeBlock(textNodes) {
    if (textNodes.length === 1) {
      return { tagged: false, text: textNodes[0].nodeValue || "" };
    }
    const parts = textNodes.map((tn, i) => `<t${i}>${tn.nodeValue || ""}</t${i}>`);
    return { tagged: true, text: parts.join("") };
  }

  function decodeTaggedBlock(translated, count) {
    const segments = new Array(count).fill(null);
    const re = /<t(\d+)>([\s\S]*?)<\/t\1>/g;
    let matched = 0;
    let m;
    while ((m = re.exec(translated)) !== null) {
      const idx = Number(m[1]);
      if (idx >= 0 && idx < count && segments[idx] === null) {
        segments[idx] = m[2];
        matched++;
      }
    }
    if (matched !== count) return null;
    return segments;
  }

  function preserveEdgeWhitespace(original, translated) {
    const lead = /^(\s*)/.exec(original)?.[1] || "";
    const trail = /(\s*)$/.exec(original)?.[1] || "";
    return `${lead}${translated.trim()}${trail}`;
  }

  function sendTranslateBatch(texts) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: "translate-batch", texts }, (res) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!res || !res.ok) {
          reject(new Error(res?.error || "Translation failed"));
          return;
        }
        resolve(res);
      });
    });
  }

  function notifyTabState() {
    chrome.runtime.sendMessage(
      {
        type: "tab-state-changed",
        translated: state.translated,
        mode: state.mode,
        lang: state.detectedLangName,
      },
      () => void chrome.runtime.lastError,
    );
  }

  async function translateBlocks(blocks, mode, runId, onProgress) {
    if (blocks.length === 0) return;

    // Group blocks into batches (~2600 chars / max 14 blocks)
    const batches = [];
    let cur = [];
    let curChars = 0;
    for (const block of blocks) {
      const encoded = encodeBlock(block.textNodes);
      const len = encoded.text.length;
      if (cur.length > 0 && (cur.length >= 14 || curChars + len > 2600)) {
        batches.push(cur);
        cur = [];
        curChars = 0;
      }
      cur.push({ block, encoded });
      curChars += len;
    }
    if (cur.length > 0) batches.push(cur);

    let doneBlocks = 0;
    const totalBlocks = blocks.length;
    const CONCURRENCY = 3;
    let nextBatch = 0;

    async function worker() {
      while (true) {
        if (state.runId !== runId) return;
        const idx = nextBatch++;
        if (idx >= batches.length) return;
        const batch = batches[idx];
        const payload = batch.map((item) => item.encoded.text);

        const res = await sendTranslateBatch(payload);
        if (state.runId !== runId) return;

        if (res.detectedLangName && !state.detectedLangName) {
          state.detectedLangName = res.detectedLangName;
        }
        if (res.engineLabel) {
          state.engineLabel = res.engineLabel;
        }

        const fallbackSingles = [];

        for (let i = 0; i < batch.length; i++) {
          const { block, encoded } = batch[i];
          const translated = res.translations[i];
          if (typeof translated !== "string") continue;

          if (mode === "bilingual") {
            applyBilingualBlock(block, encoded, translated);
          } else if (!encoded.tagged) {
            const tn = block.textNodes[0];
            if (tn.isConnected) {
              if (!state.originalTextNodes.has(tn)) {
                state.originalTextNodes.set(tn, tn.nodeValue || "");
              }
              tn.nodeValue = preserveEdgeWhitespace(
                state.originalTextNodes.get(tn),
                translated,
              );
              state.translatedTextNodes.add(tn);
            }
          } else {
            const decoded = decodeTaggedBlock(translated, block.textNodes.length);
            if (decoded) {
              for (let k = 0; k < block.textNodes.length; k++) {
                const tn = block.textNodes[k];
                if (!tn.isConnected) continue;
                if (!state.originalTextNodes.has(tn)) {
                  state.originalTextNodes.set(tn, tn.nodeValue || "");
                }
                tn.nodeValue = preserveEdgeWhitespace(
                  state.originalTextNodes.get(tn),
                  decoded[k],
                );
                state.translatedTextNodes.add(tn);
              }
            } else {
              // Translator dropped inline tags: queue individual text nodes for clean fallback
              fallbackSingles.push(...block.textNodes);
            }
          }
        }

        if (fallbackSingles.length > 0 && state.runId === runId && mode === "replace") {
          try {
            const fbRes = await sendTranslateBatch(
              fallbackSingles.map((tn) => tn.nodeValue || ""),
            );
            if (state.runId === runId) {
              for (let f = 0; f < fallbackSingles.length; f++) {
                const tn = fallbackSingles[f];
                if (!tn.isConnected) continue;
                if (!state.originalTextNodes.has(tn)) {
                  state.originalTextNodes.set(tn, tn.nodeValue || "");
                }
                tn.nodeValue = preserveEdgeWhitespace(
                  state.originalTextNodes.get(tn),
                  fbRes.translations[f] || tn.nodeValue || "",
                );
                state.translatedTextNodes.add(tn);
              }
            }
          } catch {
            // Keep original text on fallback error
          }
        }

        doneBlocks += batch.length;
        if (onProgress) onProgress(doneBlocks, totalBlocks);
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, batches.length) }, () => worker()),
    );
  }

  function applyBilingualBlock(block, encoded, translated) {
    if (!block.element || !block.element.isConnected) return;
    if (state.bilingualBlocks.has(block.element)) return;

    // Strip any <t0>...</t0> tags for clean bilingual display text
    const plainTranslated = encoded.tagged
      ? translated.replace(/<\/?t\d+>/g, "").replace(/\s{2,}/g, " ").trim()
      : translated.trim();

    if (!plainTranslated) return;
    const origPlain = block.textNodes
      .map((tn) => tn.nodeValue || "")
      .join("")
      .trim();
    if (plainTranslated.toLowerCase() === origPlain.toLowerCase()) return;

    injectBilingualStyle();
    const el = document.createElement("span");
    el.className = "ardia-tr-bilingual notranslate";
    el.setAttribute("translate", "no");
    el.textContent = plainTranslated;

    block.textNodes.forEach((tn) => state.translatedTextNodes.add(tn));
    state.bilingualBlocks.add(block.element);

    if (block.isDirectFragment && block.textNodes.length > 0) {
      const last = block.textNodes[block.textNodes.length - 1];
      last.parentNode?.insertBefore(el, last.nextSibling);
    } else {
      block.element.appendChild(el);
    }
  }

  function startMutationObserver(runId) {
    stopMutationObserver();
    if (!state.settings.autoTranslateDynamic) return;

    state.observer = new MutationObserver((mutations) => {
      if (!state.translated || state.runId !== runId) return;
      for (const m of mutations) {
        for (const added of m.addedNodes) {
          if (added.nodeType === Node.ELEMENT_NODE && !isSkippableElement(added)) {
            state.pendingRoots.add(added);
          }
        }
      }
      if (state.pendingRoots.size > 0 && !state.mutationTimer) {
        state.mutationTimer = setTimeout(async () => {
          state.mutationTimer = null;
          if (!state.translated || state.runId !== runId) return;
          const roots = Array.from(state.pendingRoots);
          state.pendingRoots.clear();
          const newBlocks = [];
          for (const r of roots) {
            if (r.isConnected) {
              newBlocks.push(...collectBlocks(r));
            }
          }
          if (newBlocks.length > 0) {
            try {
              await translateBlocks(newBlocks, state.mode, runId);
            } catch {
              // Silent for background SPA mutations
            }
          }
        }, 380);
      }
    });

    state.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  function stopMutationObserver() {
    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }
    if (state.mutationTimer) {
      clearTimeout(state.mutationTimer);
      state.mutationTimer = null;
    }
    state.pendingRoots.clear();
  }

  function restorePage({ silent = false } = {}) {
    state.runId++;
    stopMutationObserver();

    // Restore all modified text nodes losslessly
    for (const [tn, original] of state.originalTextNodes.entries()) {
      if (tn.isConnected) {
        tn.nodeValue = original;
      }
    }
    state.originalTextNodes.clear();
    state.translatedTextNodes = new WeakSet();
    state.bilingualBlocks = new WeakSet();

    // Remove bilingual overlays
    document.querySelectorAll(".ardia-tr-bilingual").forEach((el) => el.remove());

    // Restore document title
    if (state.originalTitle !== null) {
      document.title = state.originalTitle;
      state.originalTitle = null;
    }

    state.translated = false;
    state.translating = false;
    state.detectedLangName = null;
    notifyTabState();
    if (!silent) hidePill();
  }

  async function translatePage(mode = "replace") {
    // If already translated in another mode, restore cleanly first
    if (state.translated || state.translating) {
      restorePage({ silent: true });
    }

    const runId = ++state.runId;
    state.mode = mode === "bilingual" ? "bilingual" : "replace";
    state.translating = true;
    state.translated = true;
    state.detectedLangName = null;
    notifyTabState();

    renderPill({ text: "Translating page…", spinning: true });

    try {
      // Translate document title
      if (document.title && isTranslatableText(document.title)) {
        state.originalTitle = document.title;
        sendTranslateBatch([document.title])
          .then((res) => {
            if (state.runId === runId && res.translations[0]) {
              document.title = res.translations[0];
              if (res.detectedLangName && !state.detectedLangName) {
                state.detectedLangName = res.detectedLangName;
              }
            }
          })
          .catch(() => {});
      }

      const blocks = prioritizeByViewport(collectBlocks(document.body));
      if (blocks.length === 0) {
        state.translating = false;
        renderPill({ text: "Nothing to translate on this page", showControls: false });
        setTimeout(() => {
          if (!state.translating) hidePill();
        }, 2500);
        return;
      }

      await translateBlocks(blocks, state.mode, runId, (done, total) => {
        if (state.runId !== runId) return;
        const pct = Math.min(99, Math.round((done / total) * 100));
        renderPill({ text: `Translating… ${pct}%`, spinning: true });
      });

      if (state.runId !== runId) return;
      state.translating = false;
      notifyTabState();

      const langLabel = state.detectedLangName
        ? `${state.detectedLangName} → English`
        : "Translated to English";
      renderPill({ text: langLabel, showControls: true });
      startMutationObserver(runId);
    } catch (err) {
      if (state.runId !== runId) return;
      state.translating = false;
      const msg = err instanceof Error ? err.message : String(err);
      renderPill({ text: `Error: ${msg}`, error: true, showControls: true });
    }
  }

  /* ==========================================================================
   * Message Listeners (Context Menu, Popup, and Ardia Command Palette / Shortcuts)
   * ======================================================================== */

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;

    if (msg.type === "translate-page") {
      translatePage(msg.mode || (state.settings.bilingualDefault ? "bilingual" : "replace"));
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "toggle-page") {
      if (state.translated) {
        restorePage();
      } else {
        translatePage(msg.mode || (state.settings.bilingualDefault ? "bilingual" : "replace"));
      }
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "restore-page") {
      restorePage();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "translate-selection") {
      showSelectionPopover(msg.text || getSelectedText() || lastSelectionText);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "get-page-state") {
      sendResponse({
        ok: true,
        translated: state.translated,
        translating: state.translating,
        mode: state.mode,
        lang: state.detectedLangName,
      });
      return false;
    }

    return false;
  });

  // Bridge for Ardia Plugin Command Palette & cross-platform shortcuts (src/main.ts)
  window.addEventListener("ardia-translate-command", (ev) => {
    const action = ev?.detail?.action;
    if (action === "toggle-page") {
      if (state.translated) restorePage();
      else translatePage(state.settings.bilingualDefault ? "bilingual" : "replace");
    } else if (action === "translate-selection") {
      showSelectionPopover(getSelectedText() || lastSelectionText);
    } else if (action === "bilingual") {
      if (state.translated && state.mode === "bilingual") restorePage();
      else translatePage("bilingual");
    } else if (action === "restore") {
      restorePage();
    }
  });
})();

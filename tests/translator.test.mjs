import assert from "node:assert/strict";
import {
  TranslationCache,
  chunkTexts,
  formatLanguageName,
  parseJsonStringArray,
  stripFences,
  translateBatch,
} from "../extension/lib/translator.js";

async function runTests() {
  // 1. Unit tests for helpers
  assert.equal(formatLanguageName("ja"), "Japanese");
  assert.equal(formatLanguageName("zh-CN"), "Chinese (Simplified)");
  assert.equal(formatLanguageName("pt_BR"), "Portuguese (Brazil)");
  assert.equal(formatLanguageName("de"), "German");

  assert.equal(stripFences('```json\n["Hello"]\n```'), '["Hello"]');
  assert.deepEqual(parseJsonStringArray('["Hello", "World"]', 2), ["Hello", "World"]);
  assert.deepEqual(
    parseJsonStringArray('Here is the JSON:\n```json\n["One", "Two"]\n```', 2),
    ["One", "Two"],
  );
  assert.equal(parseJsonStringArray('["OnlyOne"]', 2), null);

  const chunks = chunkTexts(["aaaa", "bbbb", "cccc"], 9, 10);
  assert.deepEqual(chunks, [["aaaa", "bbbb"], ["cccc"]]);

  const cache = new TranslationCache(2);
  cache.set("a", { text: "1", lang: "ja" });
  cache.set("b", { text: "2", lang: "ja" });
  assert.equal(cache.get("a").text, "1");
  cache.set("c", { text: "3", lang: "ja" }); // evicts "b"
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.get("a").text, "1");
  assert.equal(cache.get("c").text, "3");

  // 2. Mock DeepL engine test (Free key auto-detection + XML tag handling)
  {
    let seenUrl = "";
    let seenBody = null;
    const mockFetch = async (url, init) => {
      seenUrl = url;
      seenBody = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({
          translations: [
            { text: "Click <t0>here</t0>.", detected_source_language: "DE" },
          ],
        }),
      };
    };
    const res = await translateBatch(
      ["Klicken Sie <t0>hier</t0>."],
      { engine: "deepl", deeplApiKey: "test-key:fx" },
      { fetchImpl: mockFetch, cache: new TranslationCache(10) },
    );
    assert.equal(seenUrl, "https://api-free.deepl.com/v2/translate");
    assert.equal(seenBody.tag_handling, "xml");
    assert.deepEqual(res.translations, ["Click <t0>here</t0>."]);
    assert.equal(res.detectedLang, "de");
  }

  // 3. Mock OpenAI engine test
  {
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '["Good morning", "How are you?"]' } }],
      }),
    });
    const res = await translateBatch(
      ["Bonjour", "Comment ça va ?"],
      { engine: "openai", openaiApiKey: "sk-test", openaiModel: "gpt-4o-mini" },
      { fetchImpl: mockFetch, cache: new TranslationCache(10) },
    );
    assert.deepEqual(res.translations, ["Good morning", "How are you?"]);
  }

  // 4. Mock Anthropic engine test
  {
    let seenHeaders = null;
    const mockFetch = async (_url, init) => {
      seenHeaders = init.headers;
      return {
        ok: true,
        json: async () => ({
          content: [{ type: "text", text: '["Hello world"]' }],
        }),
      };
    };
    const res = await translateBatch(
      ["こんにちは世界"],
      { engine: "anthropic", anthropicApiKey: "sk-ant-test" },
      { fetchImpl: mockFetch, cache: new TranslationCache(10) },
    );
    assert.equal(seenHeaders["anthropic-dangerous-direct-browser-access"], "true");
    assert.deepEqual(res.translations, ["Hello world"]);
  }

  // 5. Live smoke test: Google Neural MT across multiple languages
  const liveSamples = [
    "東京は日本の首都であり、世界最大級の都市圏です。",
    "Die Architektur dieses Browsers ist bemerkenswert schnell und modern.",
    "La inteligencia artificial está transformando el desarrollo de software.",
    "Le printemps arrive doucement sur les collines de Provence.",
  ];
  const liveRes = await translateBatch(
    liveSamples,
    { engine: "google" },
    { cache: new TranslationCache(100) },
  );
  assert.equal(liveRes.translations.length, liveSamples.length);
  for (let i = 0; i < liveSamples.length; i++) {
    assert.ok(
      liveRes.translations[i].length > 10 && liveRes.translations[i] !== liveSamples[i],
      `Expected translated output for sample ${i}, got: ${liveRes.translations[i]}`,
    );
  }
  console.log("Live Google Neural MT samples:");
  liveRes.translations.forEach((t, i) => console.log(`  [${i}] ${t}`));

  // 6. Live smoke test: Local HY-MT1.5-1.8B (if running on 127.0.0.1:18435)
  try {
    const health = await fetch("http://127.0.0.1:18435/health");
    if (health.ok) {
      const t0 = performance.now();
      const hymtSamples = [
        "東京は日本の首都であり、世界最大級の都市圏です。",
        "Klicken Sie <t0>hier</t0>, um den <t1>vollständigen Artikel</t1> zu lesen.",
        "La inteligencia artificial está transformando el desarrollo de software.",
        "Le printemps arrive doucement sur les collines de Provence.",
      ];
      const hymtRes = await translateBatch(
        hymtSamples,
        { engine: "hymt" },
        { cache: new TranslationCache(20) },
      );
      const elapsedMs = Math.round(performance.now() - t0);
      assert.equal(hymtRes.translations.length, hymtSamples.length);
      for (let i = 0; i < hymtSamples.length; i++) {
        assert.ok(hymtRes.translations[i].length > 8);
      }
      console.log(`Live Local HY-MT1.5-1.8B (4 parallel segments in ${elapsedMs}ms):`);
      hymtRes.translations.forEach((t, i) => console.log(`  [${i}] ${t}`));
    }
  } catch {
    console.log("Local HY-MT not running (skipped live HY-MT test)");
  }

  // 7. Live smoke test: Local Ardia LLM (if running on 127.0.0.1:18434)
  try {
    const health = await fetch("http://127.0.0.1:18434/health");
    if (health.ok) {
      const localRes = await translateBatch(
        ["おはようございます、今日も良い一日を！"],
        { engine: "local" },
        { cache: new TranslationCache(10) },
      );
      assert.ok(localRes.translations[0].length > 3);
      console.log("Live Local LLM sample:", localRes.translations[0]);
    }
  } catch {
    console.log("Local LLM not running (skipped live local test)");
  }

  console.log("ALL TESTS PASSED");
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});

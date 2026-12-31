import { command, notify } from "ardia/chrome";
import { fired } from "ardia/shortcuts";
import { active as activeTab } from "ardia/tabs";
import * as cdp from "ardia/cdp";

type TranslateAction = "toggle-page" | "translate-selection" | "bilingual" | "restore";

const COMMAND_TO_ACTION: Record<string, TranslateAction> = {
  "ardia-translate.page": "toggle-page",
  "ardia-translate.selection": "translate-selection",
  "ardia-translate.bilingual": "bilingual",
  "ardia-translate.restore": "restore",
};

async function dispatchToActiveTab(action: TranslateAction): Promise<void> {
  try {
    const tab = await activeTab();
    if (!tab || !tab.id) {
      notify("Ardia Translate", "No active tab to translate.");
      return;
    }

    const expression = `window.dispatchEvent(new CustomEvent("ardia-translate-command", { detail: { action: ${JSON.stringify(action)} } }))`;
    const cdpAny = cdp as unknown as {
      send?: (tabId: string, method: string, params?: Record<string, unknown>) => Promise<unknown>;
      call?: (tabId: string, method: string, params?: Record<string, unknown>) => Promise<unknown>;
    };

    if (typeof cdpAny.send === "function") {
      await cdpAny.send(tab.id, "Runtime.evaluate", { expression });
    } else if (typeof cdpAny.call === "function") {
      await cdpAny.call(tab.id, "Runtime.evaluate", { expression });
    }
  } catch (err) {
    console.warn("[ardia-translate] shortcut dispatch skipped:", err);
  }
}

function handleCommand(id: string): void {
  const action = COMMAND_TO_ACTION[id];
  if (action) {
    dispatchToActiveTab(action).catch((err) => console.error("[ardia-translate]", err));
  }
}

command.on((e: { command: string }) => handleCommand(e.command));
fired.on((e: { command: string }) => handleCommand(e.command));

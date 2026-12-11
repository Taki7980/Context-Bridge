/**
 * Provider registry and active-tab DOM helpers.
 * Known HTTPS AI hosts receive provider-specific selector tiers and agent trust;
 * all other HTTP(S) pages use the generic fallback with web trust.
 */

export interface ProviderEntry {
  id: string;
  name: string;
  trust: "agent" | "web";
}

export const GENERIC_PROVIDER: ProviderEntry = {
  id: "generic",
  name: "AI Assistant",
  trust: "web",
};

const KNOWN_PROVIDERS: ReadonlyArray<{ id: string; name: string; hosts: readonly string[] }> = [
  { id: "chatgpt", name: "ChatGPT", hosts: ["chatgpt.com", "chat.openai.com"] },
  { id: "claude", name: "Claude", hosts: ["claude.ai"] },
  { id: "gemini", name: "Gemini", hosts: ["gemini.google.com"] },
  { id: "perplexity", name: "Perplexity", hosts: ["perplexity.ai", "www.perplexity.ai"] },
  { id: "deepseek", name: "DeepSeek", hosts: ["chat.deepseek.com"] },
  { id: "grok", name: "Grok", hosts: ["grok.com"] },
  { id: "copilot", name: "Microsoft Copilot", hosts: ["copilot.microsoft.com"] },
];

export function resolveProvider(urlValue: string): ProviderEntry {
  try {
    const url = new URL(urlValue);
    if (url.protocol !== "https:") return GENERIC_PROVIDER;
    const host = url.hostname.toLocaleLowerCase();
    for (const entry of KNOWN_PROVIDERS) {
      if (entry.hosts.includes(host)) return { id: entry.id, name: entry.name, trust: "agent" };
    }
    return GENERIC_PROVIDER;
  } catch {
    return GENERIC_PROVIDER;
  }
}

export function isKnownProvider(urlValue: string): boolean {
  return resolveProvider(urlValue).id !== "generic";
}

export function captureVisibleConversation(
  provider: ProviderEntry | string,
  documentValue: Document = document,
  hostname = typeof location === "undefined" ? "" : location.hostname,
): { ok: boolean; text?: string; error?: string; characters?: number } {
  // Self-contained for chrome.scripting.executeScript injection: no module-scope references.
  const rawId = typeof provider === "string" ? provider : provider.id;
  const host = hostname.toLocaleLowerCase();
  const hostMap: Record<string, string> = {
    "chatgpt.com": "chatgpt",
    "chat.openai.com": "chatgpt",
    "claude.ai": "claude",
    "gemini.google.com": "gemini",
  };
  const providerId = rawId === "generic" ? (hostMap[host] ?? "generic") : rawId;

  const tier1ByProvider: Record<string, string[]> = {
    chatgpt: ["[data-message-author-role]", "[data-testid^='conversation-turn']"],
    claude: ["[data-testid^='user-message']", "[data-testid='assistant-message']", "[data-is-streaming]", "[data-message-author-role]"],
    gemini: ["user-query", "model-response", "message-content", ".query-text", "model-response .markdown"],
  };

  const tier1Default = [
    "[data-role='assistant']", "[data-role='user']", "[data-message-role]", "[data-author-role]", "[data-message-author-role]",
    "[data-testid^='conversation-turn']", "[data-testid^='user-message']", "[data-testid='assistant-message']",
    "user-query", "model-response", "message-content",
  ];

  const tier2 = [
    "main [class*='message-content']", "main [class*='chat-message']", "main [class*='message-text']",
    "[class*='message-content']", "[class*='MessageContent']", "[class*='chat-message']", "[class*='ChatMessage']",
    "[class*='message-text']", "[class*='MessageText']", "[class*='response-text']", "[class*='ResponseText']",
    "[class*='assistant-message']", "[class*='AssistantMessage']", "[class*='ai-message']", "[class*='AiMessage']",
    "[class*='bot-message']", "[class*='BotMessage']", "[class*='human-message']", "[class*='HumanMessage']",
    "[class*='user-message']", "[class*='UserMessage']",
  ];

  const tier3 = [
    "article[class*='message']", "article[class*='Message']",
    "main article p", "main p", "[role='main'] p", "article p",
  ];

  const tiers = [tier1ByProvider[providerId] ?? tier1Default, tier2, tier3];
  let candidates: Element[] = [];
  for (const tier of tiers) {
    const matched = new Set<Element>();
    for (const sel of tier) {
      for (const node of documentValue.querySelectorAll(sel)) {
        const el = node as HTMLElement;
        const content = (el.innerText ?? node.textContent ?? "").trim();
        if (content && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden") {
          matched.add(node);
        }
      }
    }
    if (matched.size > 0) {
      candidates = [...matched];
      break;
    }
  }

  const nodes = candidates.filter((node) => !candidates.some((parent) => parent !== node && parent.contains(node)));
  nodes.sort((a, b) => {
    if (typeof a.compareDocumentPosition === "function") {
      const pos = a.compareDocumentPosition(b);
      if (pos & 4) return -1;
      if (pos & 2) return 1;
    }
    return 0;
  });

  const unique = [...new Set(nodes.map((n) => ((n as HTMLElement).innerText ?? n.textContent ?? "").trim()).filter(Boolean))];
  const text = unique.join("\n\n");

  if (!text) {
    return { ok: false, error: "No visible conversation content found on this page" };
  }

  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes > 1_048_576) return { ok: false, error: "Visible conversation exceeds the 1 MiB limit", characters: text.length };

  return { ok: true, text, characters: text.length };
}

export function insertProviderText(
  provider: ProviderEntry | string,
  text: string,
  documentValue: Document = document,
  hostname = typeof location === "undefined" ? "" : location.hostname,
): { ok: boolean; insertedCharacters?: number; error?: string } {
  // Self-contained for chrome.scripting.executeScript injection: no module-scope references.
  const rawId = typeof provider === "string" ? provider : provider.id;
  const host = hostname.toLocaleLowerCase();
  const hostMap: Record<string, string> = {
    "chatgpt.com": "chatgpt",
    "chat.openai.com": "chatgpt",
    "claude.ai": "claude",
    "gemini.google.com": "gemini",
  };
  const providerId = rawId === "generic" ? (hostMap[host] ?? "generic") : rawId;

  const providerSelectors: Record<string, string[]> = {
    chatgpt: ["#prompt-textarea", "textarea[data-testid='prompt-textarea']", "div#prompt-textarea[contenteditable='true']"],
    claude: ["[data-testid='composer-input']", "div.ProseMirror[contenteditable='true']", "[contenteditable='true'][data-testid*='composer' i]"],
    gemini: ["rich-textarea [contenteditable='true']", ".ql-editor[contenteditable='true']"],
  };

  const genericSelectors = [
    "textarea[placeholder*='message' i]",
    "textarea[placeholder*='ask' i]",
    "textarea[placeholder*='chat' i]",
    "textarea[placeholder*='type' i]",
    "[contenteditable='true'][data-placeholder]",
    "[contenteditable='true'][placeholder]",
    "[contenteditable='true'][data-testid*='composer' i]",
    "div.ProseMirror[contenteditable='true']",
    ".ql-editor[contenteditable='true']",
    "[contenteditable='true'][class*='editor']",
    "[contenteditable='true'][class*='input']",
    "[contenteditable='true'][class*='composer']",
    "[contenteditable='true'][class*='message']",
    "rich-textarea [contenteditable='true']",
    "textarea",
  ];

  const isUsableComposer = (node: Element): boolean => {
    const el = node as HTMLElement;
    const ariaDisabled = typeof el.getAttribute === "function" ? el.getAttribute("aria-disabled") : null;
    return (
      el.getClientRects().length > 0 &&
      !el.hasAttribute("disabled") &&
      !el.hasAttribute("readonly") &&
      ariaDisabled !== "true" &&
      getComputedStyle(el).visibility !== "hidden"
    );
  };

  const tierList = providerSelectors[providerId] ? [providerSelectors[providerId]!, genericSelectors] : [genericSelectors];
  let unique: Element[] = [];
  for (const tier of tierList) {
    const matched = new Set<Element>();
    for (const sel of tier) {
      for (const node of documentValue.querySelectorAll(sel)) {
        if (isUsableComposer(node)) matched.add(node);
      }
    }
    if (matched.size > 0) {
      unique = [...matched];
      break;
    }
  }

  if (unique.length === 0) return { ok: false, error: "No composer input found on this page" };
  if (unique.length !== 1) return { ok: false, error: "Provider composer selector was ambiguous" };
  const target = unique[0] as HTMLTextAreaElement | HTMLElement;

  if (target instanceof HTMLTextAreaElement) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
    descriptor?.set?.call(target, text);
  } else {
    target.focus();
    target.textContent = text;
  }

  target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  target.dispatchEvent(new Event("change", { bubbles: true }));

  return { ok: true, insertedCharacters: text.length };
}

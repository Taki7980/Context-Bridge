import assert from "node:assert/strict";
import test from "node:test";
import { captureVisibleConversation, insertProviderText, isKnownProvider, resolveProvider } from "../../extension/src/providers/registry.ts";

test("resolveProvider identifies known HTTPS AI providers and falls back to generic", () => {
  const known = [
    ["https://chatgpt.com/c/fixture", "chatgpt", "ChatGPT"],
    ["https://chat.openai.com/c/fixture", "chatgpt", "ChatGPT"],
    ["https://claude.ai/chat/123", "claude", "Claude"],
    ["https://gemini.google.com/app/123", "gemini", "Gemini"],
    ["https://www.perplexity.ai/search/123", "perplexity", "Perplexity"],
    ["https://chat.deepseek.com/a/chat/123", "deepseek", "DeepSeek"],
    ["https://grok.com/c/123", "grok", "Grok"],
    ["https://copilot.microsoft.com/chats/123", "copilot", "Microsoft Copilot"],
  ] as const;
  for (const [url, id, name] of known) {
    assert.deepEqual(resolveProvider(url), { id, name, trust: "agent" });
    assert.equal(isKnownProvider(url), true);
  }
  assert.deepEqual(resolveProvider("http://chatgpt.com/c/fixture"), { id: "generic", name: "AI Assistant", trust: "web" });
  assert.deepEqual(resolveProvider("https://example.test/article"), { id: "generic", name: "AI Assistant", trust: "web" });
  assert.equal(isKnownProvider("https://example.test/article"), false);
});

test("provider capture uses tiered selectors and preserves chronological DOM order", () => {
  const makeNode = (pos: number, text: string) => ({
    pos,
    innerText: text,
    getClientRects: () => [{}],
    contains: () => false,
    compareDocumentPosition(other: { pos: number }) {
      if (this.pos < other.pos) return 4;
      if (this.pos > other.pos) return 2;
      return 0;
    },
  });
  const u1 = makeNode(1, "User turn 1");
  const m1 = makeNode(2, "Model turn 1");
  const u2 = makeNode(3, "User turn 2");
  const m2 = makeNode(4, "Model turn 2");
  Object.defineProperty(globalThis, "location", { configurable: true, value: { hostname: "gemini.google.com" } });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      querySelectorAll: (selector: string) => {
        if (selector === "user-query") return [u1, u2];
        if (selector === "model-response") return [m1, m2];
        return [];
      },
      querySelector: () => null,
      body: { innerText: "" },
    },
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: () => ({ visibility: "visible" }),
  });

  const text = "User turn 1\n\nModel turn 1\n\nUser turn 2\n\nModel turn 2";
  assert.deepEqual(captureVisibleConversation("gemini"), {
    ok: true,
    text,
    characters: text.length,
  });
});

test("provider capture fails nicely on empty text", () => {
  installBrowserFakes("chatgpt.com", [], "   ");
  assert.deepEqual(captureVisibleConversation("generic"), {
    ok: false,
    error: "No visible conversation content found on this page",
  });
});

test("provider insertion modifies exactly one composer and never emits submit gestures", () => {
  const events: string[] = [];
  class FakeTextArea {
    _value = "";
    get value() { return this._value; }
    set value(value: string) { this._value = value; }
    getClientRects() { return [{}]; }
    hasAttribute() { return false; }
    dispatchEvent(event: Event) { events.push(event.type); return true; }
  }
  Object.defineProperty(globalThis, "HTMLTextAreaElement", { configurable: true, value: FakeTextArea });
  Object.defineProperty(globalThis, "InputEvent", { configurable: true, value: class extends Event { constructor(type: string) { super(type); } } });
  const composer = new FakeTextArea();
  installBrowserFakes("chatgpt.com", [composer], "");
  const result = insertProviderText("generic", "Reviewed context only");
  assert.deepEqual(result, { ok: true, insertedCharacters: 21 });
  assert.equal(composer.value, "Reviewed context only");
  assert.deepEqual(events, ["input", "change"]);
});

function installBrowserFakes(hostname: string, nodes: unknown[], innerText: string): void {
  Object.defineProperty(globalThis, "location", { configurable: true, value: { hostname } });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { 
      querySelectorAll: () => nodes,
      querySelector: () => null,
      body: { innerText }
    },
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: () => ({ visibility: "visible" }),
  });
}

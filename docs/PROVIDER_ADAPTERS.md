# Provider adapters

Provider helpers are optional active-tab conveniences. Manual paste and reviewed copy remain the universal path.

| Adapter | Exact HTTPS hosts | Visible conversation selectors | Composer selectors |
| --- | --- | --- | --- |
| ChatGPT | `chatgpt.com`, `chat.openai.com` | `[data-message-author-role]`, `[data-testid^='conversation-turn']`, tiered generic fallbacks | `#prompt-textarea`, `textarea[data-testid='prompt-textarea']`, `div#prompt-textarea[contenteditable='true']`, generic fallbacks |
| Claude | `claude.ai` | `[data-testid^='user-message']`, `[data-testid='assistant-message']`, `[data-is-streaming]`, `[data-message-author-role]`, tiered generic fallbacks | `[data-testid='composer-input']`, `div.ProseMirror[contenteditable='true']`, composer test ID, generic fallbacks |
| Gemini | `gemini.google.com` | `user-query`, `model-response`, `message-content`, `.query-text`, `model-response .markdown`, tiered generic fallbacks | `rich-textarea [contenteditable='true']`, `.ql-editor[contenteditable='true']`, generic fallbacks |
| Perplexity / DeepSeek / Grok / Copilot | `perplexity.ai`, `www.perplexity.ai`, `chat.deepseek.com`, `grok.com`, `copilot.microsoft.com` | Tiered semantic message selectors, chat class selectors, prose fallbacks | Generic visible composer selectors |
| Generic HTTP(S) | Any other HTTP(S) host | Tiered semantic message selectors, chat class selectors, prose fallbacks (`web` trust) | Generic visible composer selectors |

## Capture contract

Capture runs after the user clicks Capture. The worker resolves the provider from the active tab's exact HTTPS hostname (`agent` trust for known HTTPS AI assistants, `web` trust for generic HTTP(S) pages), then injects one self-contained isolated function. It evaluates tiered selector groups in priority order (stopping at the first tier that yields visible non-empty nodes), excludes elements without client rectangles or with hidden visibility, removes nested duplicate nodes, sorts surviving nodes chronologically by DOM document order (`compareDocumentPosition`), deduplicates identical visible text, joins whole messages, and rejects empty or over-1-MiB results. Restricted pages never reuse a stale cached tab.

The helper does not access cookies, storage, network traffic, JavaScript framework state, form values outside the named composer, hidden messages, account identifiers, or prior tabs.

## Insertion contract

Insertion is available only after an encrypted save, exact outbound preview, final scan, warning acknowledgement, and SHA-256 digest approval. The worker verifies that the current saved revision and preview digest still match.

The injected function:

1. Resolves the active provider tier (provider-specific composer selectors first for known hosts, falling back to generic composer selectors only if none match).
2. Finds visible, enabled, non-readonly (`aria-disabled !== "true"`) candidates.
3. Requires exactly one unique composer (failing closed with an ambiguity error if multiple match).
4. Sets the reviewed string.
5. Emits one bubbling `input` and one `change` event.
6. Returns inserted character count and `submitted: false`.

It never emits keyboard/submit events, clicks, searches for arbitrary controls, modifies prior messages, approves tools, or retries broadly. Zero or multiple composers return a safe error; the side panel copies the same reviewed string as fallback.

## Tests and maintenance

Sanitized provider-shaped fixtures live in `tests/fixtures/providers`. Chromium tests bundle the real adapter module, assert visible capture for ChatGPT/Claude/Gemini, assert input/change-only insertion, and verify missing and ambiguous selector failure. No credentials or real conversations are used.

Before changing selectors:

1. Confirm the current provider DOM manually in an account you are authorized to test.
2. Prefer stable semantics, accessibility attributes, custom elements, and named test IDs.
3. Keep candidates provider-local and narrow.
4. Sanitize and update the stored fixture.
5. Run `npm run test:e2e`.
6. Manually verify that the composer is populated but no message is submitted.

Live signed-in smoke tests are intentionally not automated and were not performed in this build. Provider DOMs may change at any time; selector failure is a known recoverable condition.

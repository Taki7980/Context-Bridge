import assert from "node:assert/strict";
import test from "node:test";
import { compactText, cloneAsRevision } from "../../shared/compact.ts";
import { approximateTokens, migrateContextPack, parseContextPack, parseContextPackJson } from "../../shared/context-pack.ts";
import { createDelta } from "../../shared/delta.ts";
import { deduplicateParagraphs, findProtectedSpans, normalizeText } from "../../shared/normalize.ts";
import { POLICY_TEXT } from "../../shared/policies.ts";
import { exportPublicJson, renderDelta, renderPack } from "../../shared/render.ts";
import { makePack } from "../helpers.ts";

const ticks = String.fromCharCode(96).repeat(3);

test("strict schema accepts a valid pack and rejects unknown fields", async () => {
  const pack = await makePack();
  assert.equal(parseContextPack(pack).schemaVersion, 1);
  assert.throws(() => parseContextPack({ ...pack, unexpected: true }));
});

test("JSON import round-trips and rejects dangerous keys", async () => {
  const pack = await makePack();
  assert.deepEqual(parseContextPackJson(exportPublicJson(pack)), pack);
  const poisoned = exportPublicJson(pack).replace(/"schemaVersion": 1,/, "\"schemaVersion\": 1, \"__proto__\": {\"polluted\": true},");
  assert.throws(() => parseContextPackJson(poisoned), /Dangerous key/);
});

test("schema migration entry point accepts v1 and rejects missing or future versions", async () => {
  const pack = await makePack();
  assert.deepEqual(migrateContextPack(pack), pack);
  assert.throws(() => migrateContextPack({ ...pack, schemaVersion: 2 }), /newer unsupported/);
  const missing = { ...pack } as Record<string, unknown>;
  delete missing.schemaVersion;
  assert.throws(() => migrateContextPack(missing), /missing/);
});

test("normalization changes line endings without changing protected code", () => {
  const input = "Goal: Keep exact code\r\n\r\n" + ticks + "ts\r\nconst café = 1;\r\n" + ticks + "\r\n\r\n  prose   text  ";
  const output = normalizeText(input);
  assert.ok(output.includes(ticks + "ts\nconst café = 1;\n" + ticks));
  assert.match(output, /prose text/);
});

test("normalization separates adjacent protected spans", () => {
  assert.equal(normalizeText("`a`  \t`b`"), "`a` `b`");
  assert.equal(normalizeText("v1.0 v2.0"), "v1.0 v2.0");
});

test("blank lines collapse only outside fenced code", () => {
  const code = ticks + "\na\n\n\n\nb\n" + ticks;
  assert.equal(normalizeText("Intro\n\n\n\n" + code), "Intro\n\n\n" + code);
});

test("paragraph deduplication uses normalized offsets after CRLF", () => {
  assert.deepEqual(deduplicateParagraphs("Intro\r\n\r\nRun `npm test` now.\r\n\r\nIntro"), ["Intro", "Run `npm test` now."]);
});

test("duplicate paragraphs are removed deterministically", () => {
  assert.deepEqual(deduplicateParagraphs("Alpha\n\nBeta\n\n alpha "), ["Alpha", "Beta"]);
});

test("duplicate long lines are removed without altering protected spans", () => {
  const repeated = "This is a deliberately long repeated transcript line that is safe to deduplicate.";
  const code = ticks + "ts\nconst duplicate = true;\nconst duplicate = true;\n" + ticks;
  const output = deduplicateParagraphs(repeated + "\n" + repeated + "\n\n" + code);
  assert.equal(output[0], repeated);
  assert.equal(output[1], code);
});

test("normalization preserves a space before protected URLs and paths", () => {
  const output = normalizeText("Endpoint is https://example.test/api and file is /workspace/app.ts");
  assert.equal(output, "Endpoint is https://example.test/api and file is /workspace/app.ts");
});

test("protected spans include fences, URLs, paths, commands, errors, and identifiers", () => {
  const text = [
    ticks + "ts\nconst x = 1;\n" + ticks,
    "https://example.test/api/v1",
    "/workspace/project/src/app.ts",
    "npm test",
    "TypeError: synthetic failure\n    at demo (app.ts:1:1)",
    "commit a584a738",
  ].join("\n");
  const kinds = new Set(findProtectedSpans(text).map((span) => span.kind));
  for (const kind of ["code", "url", "path", "command", "error", "identifier"]) assert.equal(kinds.has(kind as never), true);
});

test("compactor extracts only labelled structure and preserves artifacts", async () => {
  const source = [
    "Hello",
    "",
    "Goal: Repair the capture flow",
    "",
    "Facts:\n- Chrome version is 149.0.0\n- Endpoint is https://example.test/api/v1",
    "",
    "Constraints:\n- Never click Send",
    "",
    ticks + "ts\nconst exact = true;\n" + ticks,
    "",
    "Unlabelled material remains evidence.",
    "",
    "Hello",
  ].join("\n");
  const pack = await compactText(source, { provider: "unit", title: "Capture flow", trust: "agent" });
  assert.equal(pack.goal, "Repair the capture flow");
  assert.deepEqual(pack.constraints, ["Never click Send"]);
  assert.equal(pack.facts.length, 2);
  assert.ok(pack.evidence.some((item) => item.text.includes("Unlabelled material")));
  assert.ok(pack.artifacts.some((item) => item.value.includes("const exact = true;")));
});

test("quoted history is removed only when its unquoted copy exists", async () => {
  const source = "Original detail stays.\n\n> Original detail stays.\n\n> Unique quotation stays.";
  const pack = await compactText(source, { provider: "unit", trust: "agent" });
  assert.ok(pack.evidence.some((item) => item.text === "Original detail stays."));
  assert.ok(pack.evidence.some((item) => item.text === "> Unique quotation stays."));
  assert.equal(pack.evidence.some((item) => item.text === "> Original detail stays."), false);
});

test("renderer uses safe dynamic fences and keeps exact artifacts", async () => {
  const base = await makePack();
  const value = String.fromCharCode(96).repeat(4) + "\nsynthetic\n" + String.fromCharCode(96).repeat(4);
  const pack = parseContextPack({
    ...base,
    artifacts: [{ id: crypto.randomUUID(), type: "code", value, sourceId: base.sources[0]!.id, exact: true }],
  });
  const result = renderPack(pack);
  assert.equal(result.blocked, false);
  assert.ok(result.text.includes(value));
  assert.ok(result.text.includes(String.fromCharCode(96).repeat(5) + "text"));
});

test("render budget counts evidence framing and preserves exact fits", async () => {
  const pack = await makePack();
  pack.evidence[0]!.text = "x".repeat(4_000);
  const full = renderPack(pack);
  assert.equal(renderPack(pack, { budget: full.characters }).text, full.text);
  const limited = renderPack(pack, { budget: full.characters - 1 });
  assert.equal(limited.blocked, false);
  assert.equal(limited.omittedEvidence, 1);
  assert.ok(limited.characters < full.characters);
  assert.ok(!limited.text.includes("xxx"));
});

test("policy overflow blocks a handoff even when the core fits", async () => {
  const pack = await makePack({ evidence: [], policyProfile: "lean" });
  pack.artifacts.push({ id: crypto.randomUUID(), type: "code", value: "x".repeat(4_000), sourceId: pack.sources[0]!.id, exact: true });
  const budget = renderPack(pack, { includePolicy: false }).characters;
  assert.equal(renderPack(pack, { budget }).blocked, true);
});

test("renderer blocks when protected core exceeds budget", async () => {
  const base = await makePack();
  const pack = parseContextPack({
    ...base,
    artifacts: [{ id: crypto.randomUUID(), type: "code", value: "x".repeat(5_000), sourceId: base.sources[0]!.id, exact: true }],
  });
  const result = renderPack(pack, { budget: 4_000 });
  assert.equal(result.blocked, true);
  assert.match(result.reason ?? "", /exceeding/);
});

test("revision and delta record additions and force full pack for removed constraints", async () => {
  const parent = await makePack();
  const current = cloneAsRevision(parent, { facts: [...parent.facts, "A new fact"], constraints: [] }, Date.now() + 1_000);
  const delta = createDelta(parent, current);
  assert.deepEqual(delta.fields.facts?.added, ["A new fact"]);
  assert.equal(delta.requiresFullPack, true);
  assert.equal(renderDelta(delta).blocked, true);
});

test("all policy profiles render separately and token estimates remain approximate", async () => {
  const base = await makePack();
  for (const profile of ["off", "lean", "ultra", "caveman", "review"] as const) {
    const pack = parseContextPack({ ...base, policyProfile: profile });
    const output = renderPack(pack).text;
    assert.equal(output.includes("Optional coding policy"), profile !== "off");
    if (profile !== "off") assert.ok(output.includes(POLICY_TEXT[profile]));
  }
  assert.equal(approximateTokens("12345"), 2);
});

test("compactor supports bold headings, aliases, blank-line lists, and preserves second goals and prose", async () => {
  const source = [
    "**Goal:** First primary goal",
    "",
    "### **Constraints**",
    "",
    "- Keep tests passing",
    "- Never click Send",
    "",
    "**Next steps**:",
    "",
    "1. Run npm test",
    "",
    "Open questions:",
    "- Confirm timeout budget",
    "",
    "Goal: Secondary objective worth keeping",
    "",
    "Done with the migration, now testing the service worker.",
    "",
    "Question about auth retries in the edge proxy.",
  ].join("\n");
  const pack = await compactText(source, { provider: "unit", trust: "agent" });
  assert.equal(pack.goal, "First primary goal");
  assert.deepEqual(pack.constraints, ["Keep tests passing", "Never click Send"]);
  assert.deepEqual(pack.nextActions, ["Run npm test"]);
  assert.deepEqual(pack.unresolved, ["Confirm timeout budget"]);
  assert.equal(pack.completed.length, 0);
  assert.ok(pack.evidence.some((item) => item.text.includes("Secondary objective worth keeping")));
  assert.ok(pack.evidence.some((item) => item.text.includes("Done with the migration")));
  assert.ok(pack.evidence.some((item) => item.text.includes("Question about auth retries")));
});

test("normalization protects 4-backtick fences, tilde fences, expanded commands, and skips letter-only hex words", () => {
  const quad = String.fromCharCode(96).repeat(4);
  const tilde = "~".repeat(3);
  const innerTicks = quad + "md\n" + ticks + "ts\nconst a = 1;\n" + ticks + "\n" + quad;
  const tildeBlock = tilde + "sh\npytest -q\n" + tilde;
  const text = [
    innerTicks,
    tildeBlock,
    "The defaced and acceded labels are plain English.",
    "Commit a584a738 fixed it.",
    "cargo test --workspace",
    "npx tsc --noEmit",
  ].join("\n\n");
  const spans = findProtectedSpans(text);
  assert.ok(spans.some((span) => span.kind === "code" && span.value === innerTicks));
  assert.ok(spans.some((span) => span.kind === "code" && span.value === tildeBlock));
  assert.ok(spans.some((span) => span.kind === "identifier" && span.value === "a584a738"));
  assert.equal(spans.some((span) => span.kind === "identifier" && (span.value === "defaced" || span.value === "acceded")), false);
  assert.ok(spans.some((span) => span.kind === "command" && span.value === "cargo test --workspace"));
  assert.ok(spans.some((span) => span.kind === "command" && span.value === "npx tsc --noEmit"));
});

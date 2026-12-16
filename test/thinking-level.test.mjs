import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const { default: factory } = await createJiti(import.meta.url, { tsconfigPaths: true }).import("../index.ts");

test("configuration exposes the supported thinking and response-speed contract", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.version, "2.0.0");
  assert.deepEqual(pkg.piWeb.modelSettings.thinking, {
    paths: ["thinkingLevel"],
    fallback: "low",
    autoBehavior: "session",
    options: ["auto", "off", "minimal", "low", "medium", "high", "xhigh", "max"],
  });
  assert.deepEqual(pkg.piWeb.modelSettings.speed, { paths: ["responseSpeed"] });
});

test("factory registers only the three supported command-line model flags", () => {
  const flags = new Map();
  const commands = new Map();
  const handlers = new Map();
  const pi = {
    registerFlag(name, definition) { flags.set(name, definition); },
    registerCommand(name, definition) { commands.set(name, definition); },
    on(name, handler) { handlers.set(name, handler); },
    getFlag() { return undefined; },
    getSessionName() { return undefined; },
    setSessionName() {},
    appendEntry() {},
    events: { on() { return () => {}; }, emit() {} },
  };
  factory(pi);
  assert.deepEqual([...flags.keys()], ["recap-disable", "recap-model", "recap-fallback-model"]);
  assert.deepEqual([...commands.keys()], ["recap", "recap-view"]);
  assert.equal(handlers.has("session_start"), true);
});

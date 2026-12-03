import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

test("pending archive prevents automatic work for parent, side and owned child", { skip: Boolean(process.versions.bun) }, async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const root = mkdtempSync(join(tmpdir(), "recap-archive-gate-"));
  const oldAgent = process.env.PI_CODING_AGENT_DIR;
  const oldReceipts = process.env.PI_WEB_CONTROL_RECEIPT_ROOT;
  process.env.PI_CODING_AGENT_DIR = root;
  delete process.env.PI_WEB_CONTROL_RECEIPT_ROOT;
  const project = join(root, "sessions", "project");
  const receipts = join(root, "session-control-receipts");
  const parent = join(project, "parent.jsonl");
  const side = join(project, "side.jsonl");
  const child = join(project, "side", "run", "session.jsonl");
  const fork = join(project, "fork.jsonl");
  const header = (id, parentSession) => ({ type: "session", id, ...(parentSession ? { parentSession } : {}) });
  const relation = { type: "custom", customType: "pi-web:side", data: { version: 1, parentSessionId: "parent" } };
  const context = (id, file, parentSession, branch = []) => ({ sessionManager: {
    getSessionId: () => id, getSessionFile: () => file, getHeader: () => header(id, parentSession), getBranch: () => branch,
  } });
  let db;
  try {
    mkdirSync(dirname(child), { recursive: true });
    mkdirSync(receipts, { recursive: true });
    writeFileSync(parent, `${JSON.stringify(header("parent"))}\n`);
    writeFileSync(side, `${JSON.stringify(header("side", parent))}\n${JSON.stringify(relation)}\n`);
    writeFileSync(child, `${JSON.stringify(header("child", side))}\n`);
    writeFileSync(fork, `${JSON.stringify(header("fork", parent))}\n`);
    const { default: factory, isSessionArchivePending } = await createJiti(import.meta.url).import("../index.ts");
    assert.equal(await isSessionArchivePending(context("parent", parent)), false);
    db = new DatabaseSync(join(receipts, "receipts.sqlite"));
    db.exec("CREATE TABLE archive_intents(session_id TEXT NOT NULL, phase TEXT NOT NULL)");
    db.prepare("INSERT INTO archive_intents(session_id,phase) VALUES (?,?)").run("parent", "waiting");
    assert.equal(await isSessionArchivePending(context("parent", parent)), true);
    assert.equal(await isSessionArchivePending(context("side", side, parent, [relation])), true);
    assert.equal(await isSessionArchivePending(context("child", child, side)), true);
    assert.equal(await isSessionArchivePending(context("fork", fork, parent)), false);
    const handlers = {};
    const pi = { registerFlag() {}, registerCommand() {}, on(name, handler) { handlers[name] = handler; }, getFlag() {},
      getSessionName() {}, setSessionName() {}, appendEntry() { throw new Error("pending archive must not start a request"); } };
    const ctx = { ...context("parent", parent), hasUI: true, ui: { notify() {}, setWidget() {} } };
    factory(pi);
    await handlers.session_start({}, ctx);
    assert.deepEqual(await handlers.input({}, ctx), { action: "handled" });
    await handlers.session_shutdown({}, ctx);
    db.prepare("UPDATE archive_intents SET phase='cancelled'").run();
    assert.equal(await isSessionArchivePending(context("parent", parent)), false);
  } finally {
    db?.close();
    if (oldAgent === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldAgent;
    if (oldReceipts === undefined) delete process.env.PI_WEB_CONTROL_RECEIPT_ROOT; else process.env.PI_WEB_CONTROL_RECEIPT_ROOT = oldReceipts;
    rmSync(root, { recursive: true, force: true });
  }
});

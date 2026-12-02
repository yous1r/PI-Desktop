import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import test from "node:test";
import ts from "typescript";
import { ErrorCodes } from "../../../packages/shared/src/errors.ts";
import { IPC } from "../../../packages/shared/src/protocol.ts";

function load(relative, imports) {
  const file = new URL(relative, import.meta.url);
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    fileName: path.resolve(file.pathname),
  });
  const module = { exports: {} };
  new Function("require", "exports", "module", outputText)((id) => {
    assert.ok(Object.hasOwn(imports, id), `unexpected dependency: ${id}`);
    return imports[id];
  }, module.exports, module);
  return module.exports;
}

const { createSessionCoordination } = load("../electron/main/runtime/session-coordination.ts", {
  "@pi-desktop/shared": {},
  "../notification-policy": {},
});

function buildHarness({ hostCall, sidecarCall, onSessionDeleted = () => undefined }) {
  const handlers = new Map();
  const activeTurns = new Map();
  const coordination = createSessionCoordination({ activeTurns, getMainWindow: () => null, getViewingSessionId: () => null });
  const { acquireSessionOperation, isSessionBusy, turnFinalizations } = coordination;
  const dropped = [];
  const cleanup = [];
  const host = { call: (method, input) => hostCall(method, input) };
  const sidecar = sidecarCall
    ? {
      call: (method, input) => sidecarCall(method, input),
      clearProjectInstructionRoot: (id) => cleanup.push(["instructionRoot", id]),
      clearVendorAuthBindings: (id) => cleanup.push(["vendorAuth", id]),
    }
    : null;
  const { registerSessionIpc } = load("../electron/main/ipc/session-ipc.ts", {
    electron: { shell: {} },
    "node:fs": fs,
    "node:path": path,
    "@pi-desktop/shared": { ErrorCodes, IPC },
    "../importers": {},
    "../services/session-collaboration": {},
    "../bootstrap/remote-hosts.js": { getActiveRemoteHostsBoot: () => null },
    "../services/session-search": {
      searchSessionsAcrossSources: async () => ({ hits: [], nextOffset: null }),
    },
  });
  registerSessionIpc({
    registrar: { handle: (channel, handler) => handlers.set(channel, handler) },
    getHost: () => host,
    getSidecar: () => sidecar,
    dataDir: "data-dir",
    activeTurns,
    sessionProjects: new Map(),
    persistenceOutbox: { dropSession: async (id) => dropped.push(id) },
    logger: { app() {} },
    plugins: { broadcastEvent() {} },
    sessionCapabilityContext: async () => ({ providers: [], defaults: {} }),
    enrichSession: (session) => session,
    acquireSessionOperation,
    beginTranscriptRewrite: async () => async () => undefined,
    forgetTranscriptRewriteHistory() {},
    stripWinLongPrefix: (value) => value,
    modeCatalog: {},
    isSessionBusy,
    onSessionDeleted,
  });
  return { handlers, activeTurns, dropped, cleanup, acquireSessionOperation, turnFinalizations };
}

const sessionDelete = (h, id) => h.handlers.get(IPC.invoke.sessionDelete)(id);

test("a session with a registered turn refuses deletion before the host is called", async () => {
  let deleteCalls = 0;
  const h = buildHarness({
    hostCall: async (method) => {
      if (method === "session.delete") {
        deleteCalls += 1;
        return { deleted: true };
      }
      return {};
    },
  });
  h.activeTurns.set("s1", "turn-1");
  await assert.rejects(
    sessionDelete(h, "s1"),
    (error) => error.errorCode === ErrorCodes.AGENT_BUSY &&
      /running session/.test(error.message),
  );
  assert.equal(deleteCalls, 0, "the host cascade never ran against a live turn");
  assert.deepEqual(h.dropped, []);
});

test("a turn registered while a prompt held the operation is still refused", async () => {
  // vastsa's repro: the prompt setup acquires the operation, registers its
  // durable turn, and releases; a delete issued afterwards must still see
  // the turn because the check now runs after acquiring.
  let deleteCalls = 0;
  const h = buildHarness({
    hostCall: async (method) => {
      if (method === "session.delete") {
        deleteCalls += 1;
        return { deleted: true };
      }
      return {};
    },
    sidecarCall: async () => assert.fail("a running session must not be retired"),
    onSessionDeleted: () => assert.fail("a running session was not deleted"),
  });
  // Issue the delete while prompt setup owns the operation, before its turn
  // exists. The busy check must use the state after prompt admission.
  const releasePromptOperation = await h.acquireSessionOperation("s1");
  const deletion = sessionDelete(h, "s1");
  h.activeTurns.set("s1", "durable-turn");
  releasePromptOperation();
  await assert.rejects(
    deletion,
    (error) => error.errorCode === ErrorCodes.AGENT_BUSY,
  );
  assert.equal(deleteCalls, 0);
});

test("a delete holds the operation for its duration, so no turn can begin behind it", async () => {
  let releaseHost;
  let deleteCalls = 0;
  const h = buildHarness({
    hostCall: async (method) => {
      if (method === "session.delete") {
        deleteCalls += 1;
        await new Promise((resolve) => { releaseHost = resolve; });
        return { deleted: true };
      }
      return {};
    },
  });
  const deleting = sessionDelete(h, "s1");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(deleteCalls, 1, "the host call started while the operation is held");
  assert.equal(typeof releaseHost, "function");
  releaseHost();
  const result = await deleting;
  assert.deepEqual(result, { deleted: true });
  assert.deepEqual(h.dropped, ["s1"], "the outbox drop follows the host cascade");
});

test("finalization still owns the session after activeTurns has been cleared", async () => {
  const h = buildHarness({
    hostCall: async () => assert.fail("deletion must wait for finalization"),
    sidecarCall: async () => assert.fail("finalization may still use the runtime"),
  });
  const finalization = Promise.withResolvers();
  h.turnFinalizations.set("s1:turn-1", finalization.promise);
  try {
    await assert.rejects(sessionDelete(h, "s1"), { errorCode: ErrorCodes.AGENT_BUSY });
    assert.deepEqual(h.dropped, []);
  } finally {
    finalization.resolve();
  }
});

test("deletion waits for idle runtime retirement, then drops state and notifies the view", async () => {
  const retirementStarted = Promise.withResolvers();
  const retirement = Promise.withResolvers();
  const order = [];
  const h = buildHarness({
    hostCall: async (method, input) => {
      assert.equal(method, "session.delete");
      assert.deepEqual(input, { id: "s1" });
      assert.deepEqual(h.cleanup, [["instructionRoot", "s1"], ["vendorAuth", "s1"]]);
      order.push("delete");
      return { deleted: true };
    },
    sidecarCall: async (method, input) => {
      assert.equal(method, "agent.disposeSession");
      assert.deepEqual(input, { sessionId: "s1", reason: "session-close" });
      order.push("retire");
      retirementStarted.resolve();
      await retirement.promise;
    },
    onSessionDeleted: (id) => {
      assert.equal(id, "s1");
      assert.deepEqual(h.dropped, ["s1"]);
      order.push("notify");
    },
  });
  const deletion = sessionDelete(h, "s1");
  await retirementStarted.promise;
  assert.deepEqual(order, ["retire"]);
  const queuedOperation = h.acquireSessionOperation("s1").then((release) => {
    order.push("queued operation");
    release();
  });
  retirement.resolve();
  assert.deepEqual(await deletion, { deleted: true });
  await queuedOperation;
  assert.deepEqual(order, ["retire", "delete", "notify", "queued operation"]);
});

test("a failed Host deletion does not discard outbox state or notify the view", async () => {
  const h = buildHarness({
    hostCall: async (method) => {
      assert.equal(method, "session.delete");
      throw new Error("Host delete failed");
    },
    sidecarCall: async () => ({}),
    onSessionDeleted: () => assert.fail("no session was deleted"),
  });
  await assert.rejects(sessionDelete(h, "s1"), /Host delete failed/);
  assert.deepEqual(h.dropped, []);
});

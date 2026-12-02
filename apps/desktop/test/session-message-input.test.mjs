import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { resolveSessionMessageInput, sessionMessageIdForPrompt } from "@pi-desktop/host-runtime";
import { IPC } from "@pi-desktop/shared";

register(new URL("./helpers/ts-import-hooks.mjs", import.meta.url));
const { registerAgentIpc } = await import("../electron/main/ipc/agent-ipc.ts");
const { createModeRunCoordinator } = await import("../electron/main/runtime/mode-runs.ts");
const { createSessionCoordination } = await import("../electron/main/runtime/session-coordination.ts");

const task = {
  content: "/review the requested change",
  origin: { messageId: "task-1", sourceSessionId: "sender", sourceTitle: "Coordinator", targetSessionId: "target", kind: "task" },
};
const receipt = (name) => ({ messageId: `receipt-${name}`, sourceSessionId: `worker-${name}`, sourceTitle: `Worker ${name}`, replyToMessageId: `task-${name}` });
const survivors = [receipt("B"), receipt("C")];
const frozenReport = {
  content: "Worker B: completed\n/review is literal report text.\n\nWorker C: completed\npi-desktop://session/report-link\n",
  origin: { ...survivors[0], targetSessionId: "target", kind: "completion", completionSources: survivors },
};
const queued = { sessionId: "target", sessionMessageId: "receipt-A", content: "/mcp:stale preview for A pi-desktop://session/preview-link" };
const response = { accepted: true, turnId: "turn-1" };

test("the dispatch key selects a Host claim, not caller-provided provenance", () => {
  const caller = { sessionMessage: frozenReport.origin };
  assert.equal(sessionMessageIdForPrompt(caller), undefined);
  assert.equal(resolveSessionMessageInput("target", undefined, { sessionMessage: frozenReport }), undefined);
  const key = sessionMessageIdForPrompt({ ...caller, sessionMessageId: "  task-1  " });
  assert.equal(key, "task-1");
  assert.deepEqual(resolveSessionMessageInput("target", key, { sessionMessage: task }), task);
});

/** Exercise real IPC, session locking, and mode preparation against Host/sidecar fixtures. */
function promptFixture({ beginTurn = () => ({ turnId: "turn-1" }), dispatch = () => response, revision, pushQueued, modeDefinition } = {}) {
  const handlers = new Map();
  const calls = [], sidecarCalls = [], rows = [], events = [];
  const observed = [], started = [], finished = [];
  const mode = modeDefinition?.id ?? "agent";
  const activeTurns = new Map(), completionNoticeTurns = new Set();
  const coordination = createSessionCoordination({
    activeTurns, getMainWindow: () => null, getViewingSessionId: () => null,
    onTurnStarted: (...args) => started.push(args),
  });
  const host = { async call(method, params) {
    calls.push({ method, params });
    if (method === "settings.get") return {};
    if (method === "session.get") return { session: { id: params.id, mode, messages: [] } };
    if (method === "session.beginTurn") return structuredClone(await beginTurn(params));
    if (method === "modes.get" && modeDefinition) return { run: null };
    if (method === "modes.start" && modeDefinition) return {
      claimed: true, enteredStage: true, definition: modeDefinition,
      run: { id: "run-1", stageId: "work", input: params.input, artifactPaths: {} },
    };
    if (method === "session.truncateFrom" && revision) return { revision };
    if (method === "session.appendMessage") {
      rows.push(structuredClone(params.message));
      return { insertedUserMessageId: params.message.id };
    }
    assert.fail(`unexpected Host RPC: ${method}`);
  } };
  const sidecar = { setProjectInstructionRoot() {}, clearProjectInstructionRoot() {}, clearVendorAuthBindings() {}, async call(method, params) {
    sidecarCalls.push({ method, params: structuredClone(params) });
    return dispatch(method, params);
  } };
  const modeRuns = createModeRunCoordinator({
    getHost: () => host,
    catalog: { definition: async (id) => id === modeDefinition?.id ? modeDefinition : undefined },
  });
  registerAgentIpc({
    registrar: { handle: (channel, handler) => handlers.set(channel, handler) },
    getHost: () => host, getSidecar: () => sidecar,
    getAgentHostBridge: () => pushQueued ? { queue: { push: pushQueued } } : null,
    modeRuns,
    logger: { app() {} }, agentExtensions: { cancelPrompts() {} }, cancelSessionTools() {},
    persistenceOutbox: { async flush() {} }, dataDir: "/unused-no-attachments",
    ...coordination, activeTurns, completionNoticeTurns, approvedExecutionIdsBySession: new Map(), claimedExecutionSessions: new Map(),
    resolveAgentRuntimeLaunch: async (sessionId) => ({ providerId: "provider", modelId: "model",
      sidecarParams: { sessionId, mode, provider: { modelConfig: { input: ["text"] } } } }),
    finishTurn: async (...args) => { finished.push(args); },
    observePersistedUserMessage: (input) => observed.push(input),
    emitAgentEvent: (event) => events.push(event), setNotificationViewingSessionId() {},
    optionalWorkspaceRoot: async () => null,
    composerCommandService: { buildComposerCommands: async () => [{ kind: "skill", name: "review", skillId: "review" }] },
    loadComposerTemplatesCached: async () => [],
  });
  return {
    prompt: handlers.get(IPC.invoke.agentPrompt), abort: handlers.get(IPC.invoke.agentAbort),
    enqueue: handlers.get(IPC.invoke.agentQueuePush),
    calls, sidecarCalls, rows, events, observed, started, finished, completionNoticeTurns,
  };
}

test("prompt IPC uses only the frozen batch when the first queued receipt was cancelled", async () => {
  const f = promptFixture({ beginTurn: ({ sessionId, sessionMessageId, permissionCeiling }) => {
    assert.equal(sessionId, "target");
    assert.equal(sessionMessageId, "receipt-A", "claim by the original queue key, not the first surviving receipt");
    assert.equal(permissionCeiling, "ask");
    return { turnId: "turn-1", permissionCeiling, sessionMessage: frozenReport };
  } });
  const result = await f.prompt({ ...queued, permissionMode: "ask", sessionMessage: task.origin,
    __revisionMeta: { rootUserId: "forged", activeRevision: 1, revisionCount: 2 } });
  assert.deepEqual(result, response);
  assert.deepEqual(f.calls.filter(c => c.method === "session.get").map(c => c.params.id), ["target"], "neither preview nor report links are Composer attachments");
  assert.equal(f.calls.some(c => c.method.startsWith("modes.")), false, "an Agent turn need not claim a mode run");
  assert.equal(f.rows.length, 1);
  const [row] = f.rows;
  assert.equal(row.turnId, "turn-1");
  assert.equal(row.content, frozenReport.content);
  assert.deepEqual(row.sessionMessage, frozenReport.origin);
  assert.equal(row.command, undefined);
  assert.equal(row.attachments, undefined);
  assert.equal(row.revisionRootId, undefined);
  assert.deepEqual(f.events.map(({ event }) => [event.type, event.message]), [["message_start", row], ["message_end", row]]);
  assert.deepEqual(f.sidecarCalls.map(c => c.method), ["agent.prompt"]);
  const sent = f.sidecarCalls[0].params;
  assert.equal(sent.content, row.content, "even the trailing newline belongs to the Host claim");
  assert.deepEqual(sent.sessionMessage, row.sessionMessage);
  assert.deepEqual(sent.attachments, []);
  assert.equal(sent.userMessageId, row.id);
  assert.deepEqual(f.started, [["target", "turn-1"]]);
  assert.deepEqual([...f.completionNoticeTurns], ["turn-1"]);
  assert.deepEqual(f.observed, [], "a delivery is not a human submission");
});

test("a staged turn claims the frozen Host delivery before sidecar dispatch", async () => {
  const modeDefinition = {
    version: 1, id: "review", label: "Review", description: "", source: "user",
    permission: "contract", prompt: "Review the changes.", artifacts: [], returnTo: "agent",
    budget: { maxTurns: 20, maxTokens: null },
    stages: [{ id: "work", prompt: "Review.", permission: "contract", loop: false, onEnter: [], onCompaction: [], exit: [] }],
  };
  const f = promptFixture({ modeDefinition, beginTurn: () => ({ turnId: "turn-1", sessionMessage: frozenReport }) });
  assert.deepEqual(await f.prompt(queued), response);
  assert.deepEqual(f.calls.map(c => c.method), ["settings.get", "session.get", "session.beginTurn", "modes.get", "modes.start", "session.appendMessage"]);
  assert.deepEqual(f.calls.find(c => c.method === "modes.start").params, {
    sessionId: "target", turnId: "turn-1", input: frozenReport.content,
  });
  const sent = f.sidecarCalls[0].params;
  assert.equal(sent.mode, modeDefinition.id);
  assert.deepEqual(sent.modeDefinition, modeDefinition);
  assert.deepEqual(sent.modeTurn, {
    runId: "run-1", stageId: "work", origin: "user", enteredStage: true,
    input: frozenReport.content, artifactPaths: {},
  });
  assert.equal(sent.content, frozenReport.content);
});

test("a ledger task is literal input and cannot acquire a caller's completion identity", async () => {
  const f = promptFixture({ beginTurn: () => ({ turnId: "turn-1", sessionMessage: task }) });
  await f.prompt({ sessionId: "target", sessionMessageId: "task-1", content: "/review forged", sessionMessage: frozenReport.origin });
  assert.equal(f.rows[0].content, task.content);
  assert.equal(f.rows[0].command, undefined);
  assert.deepEqual(f.sidecarCalls[0].params.sessionMessage, task.origin);
  assert.equal(f.sidecarCalls[0].params.content, task.content);
  assert.equal(f.completionNoticeTurns.size, 0);
});

test("invalid direct or queued delivery requests never edit history, claim a turn, or fail the named delivery", async () => {
  const pushed = [];
  const f = promptFixture({ pushQueued: async (entry) => pushed.push(entry) });
  for (const mutation of [
    { sessionMessageId: " " }, { sessionMessageId: 1 }, { messageId: "renderer-id" }, { userMessageId: "queued-id" },
    { attachments: [] }, { truncateBefore: 0 }, { truncateFromMessageId: "user-1" }, { startGoal: true },
    { voiceOrigin: { callId: "call", operationId: "op" } },
  ]) {
    await assert.rejects(f.prompt({ ...queued, ...mutation }), { errorCode: "INVALID_ARGUMENT" });
    await assert.rejects(f.enqueue({ ...queued, ...mutation }), { errorCode: "INVALID_ARGUMENT" });
  }
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.sidecarCalls, []);
  assert.deepEqual(f.started, []);
  assert.deepEqual(pushed, []);
  await f.enqueue({ ...queued, sessionMessageId: "  receipt-A  " });
  assert.deepEqual(pushed, [queued]);
});

test("a Host refusal to claim a delivery is not authority to fail it", async () => {
  const f = promptFixture({ beginTurn: () => { throw Object.assign(new Error("delivery targets another session"), { errorCode: "PERMISSION_DENIED" }); } });
  await assert.rejects(f.prompt({ ...queued, sessionId: "other" }), { errorCode: "PERMISSION_DENIED" });
  assert.equal(f.calls.some(c => c.method === "session.collaboration.fail"), false);
  assert.deepEqual(f.finished, []);
  assert.deepEqual(f.started, []);
  assert.deepEqual(f.rows, []);
  assert.deepEqual(f.sidecarCalls, []);
});

test("an incomplete or mismatched claim closes only its opened turn without dispatching", async () => {
  for (const sessionMessage of [undefined, { ...frozenReport, origin: { ...frozenReport.origin, targetSessionId: "other" } }, task]) {
    const f = promptFixture({ beginTurn: () => ({ turnId: "opened", sessionMessage }) });
    await assert.rejects(f.prompt(queued), { errorCode: "CONFLICT" });
    assert.deepEqual(f.finished, [["target", "error", "CONFLICT", { turnId: "opened" }]]);
    assert.equal(f.calls.some(c => c.method === "session.collaboration.fail"), false);
    assert.deepEqual(f.rows, []);
    assert.deepEqual(f.sidecarCalls, []);
    assert.equal(f.completionNoticeTurns.size, 0);
  }
});

test("a valid delivery claim does not bypass the per-turn ceiling", async () => {
  const f = promptFixture({ beginTurn: () => ({ turnId: "turn-1", sessionMessage: frozenReport }) });
  await assert.rejects(f.prompt({ ...queued, permissionMode: "ask" }), { errorCode: "PERMISSION_CEILING_UNAVAILABLE" });
  assert.deepEqual(f.finished, [["target", "error", "PERMISSION_CEILING_UNAVAILABLE", { turnId: "turn-1" }]]);
  assert.deepEqual(f.rows, []);
  assert.deepEqual(f.sidecarCalls, []);
});

test("a receipt accepts a stricter recorded ceiling but refuses a wider one", async () => {
  const fixture = recorded => promptFixture({ beginTurn: () => ({ turnId: "turn-1", permissionCeiling: recorded, sessionMessage: frozenReport }) });
  const stricter = fixture("ask");
  assert.deepEqual(await stricter.prompt({ ...queued, permissionMode: "accept-edits" }), response);
  const wider = fixture("auto");
  await assert.rejects(wider.prompt({ ...queued, permissionMode: "ask" }), { errorCode: "PERMISSION_CEILING_UNAVAILABLE" });
  assert.deepEqual(wider.sidecarCalls, []);
});

test("a sidecar error releases the completion notice for its durable turn", async () => {
  const f = promptFixture({ beginTurn: () => ({ turnId: "turn-1", sessionMessage: frozenReport }), dispatch: () => {
    assert.ok(f.completionNoticeTurns.has("turn-1"));
    throw Object.assign(new Error("prompt refused"), { errorCode: "MODEL_UNAVAILABLE" });
  } });
  await assert.rejects(f.prompt(queued), { errorCode: "MODEL_UNAVAILABLE" });
  assert.deepEqual(f.finished, [["target", "error", "MODEL_UNAVAILABLE", { turnId: "turn-1" }]]);
  assert.equal(f.completionNoticeTurns.size, 0);
});

test("a human history replacement keeps the Host revision and the renderer's message ID", async () => {
  const f = promptFixture({ revision: { rootUserId: "original", revisionCount: 2, activeRevision: 1 } });
  const messageId = "11111111-1111-1111-1111-111111111111";
  await f.prompt({ sessionId: "target", content: "edited", messageId, truncateFromMessageId: "original", sessionMessage: frozenReport.origin });
  const [row] = f.rows;
  assert.equal(row.content, "edited");
  assert.equal(row.sessionMessage, undefined);
  assert.equal(row.id, messageId);
  assert.deepEqual([row.revisionRootId, row.revisionCount, row.activeRevision], ["original", 2, 1]);
  assert.deepEqual(f.calls.filter(c => c.method === "session.truncateFrom").map(c => c.params), [{ sessionId: "target", fromMessageId: "original" }]);
  assert.equal(f.sidecarCalls.at(-1).params.userMessageId, messageId);
  assert.equal(f.completionNoticeTurns.size, 0);
});

test("abort waits for prompt admission before dispatching to the sidecar", async () => {
  const admitted = Promise.withResolvers(), gate = Promise.withResolvers();
  const f = promptFixture({ dispatch: async (method) => {
    if (method === "agent.prompt") { admitted.resolve(); await gate.promise; return response; }
    assert.equal(method, "agent.abort");
    return { ok: true, aborted: true };
  } });
  const prompt = f.prompt({ sessionId: "target", content: "hello", sessionMessage: frozenReport.origin });
  await admitted.promise;
  const abort = f.abort({ sessionId: "target" });
  assert.deepEqual(f.sidecarCalls.map(c => c.method), ["agent.prompt"]);
  gate.resolve();
  await Promise.all([prompt, abort]);
  assert.equal(f.rows[0].sessionMessage, undefined);
  assert.deepEqual(f.observed, [{ sessionId: "target", turnId: "turn-1", messageId: f.rows[0].id }]);
  assert.deepEqual(f.sidecarCalls[1], { method: "agent.abort", params: { sessionId: "target", turnId: "turn-1" } });
  assert.deepEqual(f.finished, [["target", "aborted", "TURN_ABORTED", { turnId: "turn-1" }]]);
});

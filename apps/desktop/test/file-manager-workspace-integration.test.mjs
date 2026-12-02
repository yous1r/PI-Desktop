import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const desktop = require("../resources/plugins/pi.file-manager/desktop.js");
const workspace = require("../resources/plugins/pi.file-manager/main.js");

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "pi-file-manager-integration-"));
  const primary = join(directory, "project");
  const secondary = join(directory, "secondary");
  const local = join(directory, "attachment.txt");
  const remoteContext = { authority: { kind: "remote" } };
  await Promise.all([mkdir(primary), mkdir(secondary)]);
  await Promise.all([
    writeFile(join(primary, "note.txt"), "project text"),
    writeFile(join(secondary, "note.txt"), "secondary text"),
    writeFile(local, "local attachment"),
  ]);
  const native = {
    path: primary, name: "project", projectId: "project-id", executionContext: remoteContext,
    roots: [{ path: primary, name: "project", primary: true }, { path: secondary, name: "secondary" }],
  };
  const legacy = { path: "remote-project:project-id", remote: { path: primary, readOnly: true } };
  const previous = globalThis.pi;
  let available = true;
  const forwarded = [];
  const api = {
    workspace: {
      get: async () => available ? native : legacy,
      getContext: async () => remoteContext,
      isAvailable: async () => available,
      invoke: async (channel, payload) => {
        forwarded.push(channel);
        return workspace.onWorkspaceInvoke(channel, payload);
      },
    },
    fs: {
      stat: async (path) => {
        if (path !== local) throw Object.assign(new Error("no local grant"), { code: "PERMISSION_DENIED" });
        return stat(path);
      },
      list: async () => [{ name: ".env", path: ".env" }, { name: "note.txt", path: "note.txt" }],
      readPreview: async () => ({ kind: "text", encoding: "utf8", content: "scoped remote content", mtimeMs: 3, size: 21 }),
    },
    plugin: { getDataPath: async () => null, getSettings: async () => ({}), setSettings: async () => {} },
  };
  globalThis.pi = api;
  t.after(async () => {
    await desktop.onUnload();
    globalThis.pi = previous;
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  await desktop.onLoad();
  return { primary, secondary, local, api, native, forwarded, decline: () => { available = false; } };
}

test("the shipped Desktop entry routes authorized native workspace and Git calls beside the project", async (t) => {
  const f = await fixture(t);
  execFileSync("git", ["-C", f.primary, "init", "-q"]);
  const payload = { workspacePath: f.primary, expectedRoot: f.primary, path: "note.txt" };
  const read = await desktop.onPanelInvoke("fm.read", payload);
  assert.equal(read.text, "project text");
  assert.deepEqual((await desktop.onPanelInvoke("fm.editors")).editors, []);
  const save = await desktop.onPanelInvoke("fm.write", {
    ...payload, text: "workspace edit", expectedMtimeMs: read.mtimeMs, expectedSize: read.size,
  });
  assert.equal(save.ok, true, JSON.stringify(save));
  const changes = await desktop.onPanelInvoke("fm.git.changes", {
    workspacePath: f.primary, rootPath: f.primary, projectId: f.native.projectId,
  });
  assert.equal(changes.ok, true, JSON.stringify(changes));
  assert.ok(JSON.stringify(changes).includes("note.txt"));
  assert.deepEqual(f.forwarded, ["fm.read", "fm.editors", "fm.write", "fm.git.changes"]);
  assert.equal(await readFile(join(f.primary, "note.txt"), "utf8"), "workspace edit");
  assert.equal(await readFile(join(f.secondary, "note.txt"), "utf8"), "secondary text");
});

test("native saves reject stale project and folder identities, including a change during path resolution", async (t) => {
  const f = await fixture(t);
  const write = { workspacePath: f.primary, expectedRoot: f.primary, path: "note.txt", text: "stale" };
  assert.equal((await desktop.onPanelInvoke("fm.write", { ...write, workspacePath: f.secondary })).code, "WORKSPACE_CHANGED");
  assert.equal((await desktop.onPanelInvoke("fm.write", { ...write, expectedRoot: f.secondary })).code, "WORKSPACE_CHANGED");
  let gets = 0;
  f.api.workspace.get = async () => (++gets === 1 ? f.native : { ...f.native, path: f.secondary, projectId: "other", roots: undefined });
  assert.equal((await desktop.onPanelInvoke("fm.write", write)).code, "WORKSPACE_CHANGED");
  assert.equal(await readFile(join(f.primary, "note.txt"), "utf8"), "project text");
  assert.equal(await readFile(join(f.secondary, "note.txt"), "utf8"), "secondary text");
});

test("declining native execution keeps scoped remote reads and Desktop-only granted attachments", async (t) => {
  const f = await fixture(t);
  f.decline();
  const attachment = { path: f.local, external: true };
  assert.equal((await workspace.onWorkspaceInvoke("fm.read", attachment)).code, "PERMISSION_DENIED");
  assert.equal((await desktop.onPanelInvoke("fm.read", attachment)).text, "local attachment");
  assert.equal((await desktop.onPanelInvoke("fm.write", { ...attachment, text: "Desktop edit" })).ok, true);
  assert.equal(await readFile(f.local, "utf8"), "Desktop edit");
  assert.equal((await desktop.onPanelInvoke("fm.read", { ...attachment, path: join(f.secondary, "note.txt") })).code, "PERMISSION_DENIED");
  assert.equal((await desktop.onPanelInvoke("fm.delete", attachment)).code, "PERMISSION_DENIED");
  const listing = await desktop.onPanelInvoke("fm.list", { path: "" });
  assert.deepEqual(listing.entries.map(entry => entry.name), ["note.txt"]);
  assert.equal((await desktop.onPanelInvoke("fm.write", { path: "note.txt", text: "bad" })).code, "REMOTE_READ_ONLY");
  assert.deepEqual(f.forwarded, []);
});

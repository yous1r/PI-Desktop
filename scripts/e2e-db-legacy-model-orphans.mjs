import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Host, resolveHostBinary } from "./e2e/host.mjs";

// All records are synthetic. Retain the profiles for inspecting failed upgrades.
const scratch = process.env.PI_SCRATCH_DIR ?? tmpdir();
const latestSchema = 36;
const modelRows = "SELECT * FROM models ORDER BY provider_id,model_id";

function rebuild(db, table, transform) {
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE name=?").get(table);
  const objects = db.prepare(
    "SELECT sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL",
  ).all(table);
  const changed = transform(sql);
  assert.notEqual(changed, sql, `fixture must restore the legacy ${table} constraint`);
  db.exec(`CREATE TABLE ${table}_fixture ${changed.slice(changed.indexOf("("))}`);
  db.exec(`INSERT INTO ${table}_fixture SELECT * FROM ${table};
    DROP TABLE ${table}; ALTER TABLE ${table}_fixture RENAME TO ${table};`);
  for (const object of objects) db.exec(object.sql);
}

for (const version of [30, 31, 32]) {
  const profile = mkdtempSync(join(scratch, "pi-desktop-model-upgrade-"));
  const dataDir = join(profile, "data");
  const agentsDir = join(profile, "agents");
  mkdirSync(agentsDir);
  const host = new Host(resolveHostBinary(), dataDir, {
    env: { PI_DESKTOP_AGENTS_DIR: agentsDir },
  });
  const file = join(dataDir, "pi.sqlite");
  try {
    await host.start();
    const { session } = await host.call("session.create", {
      mode: "agent", title: "Saved upgrade fixture",
    });
    await host.stop();
    let models;
    let violations;
    const db = new DatabaseSync(file);
    try {
      assert.equal(db.prepare("PRAGMA user_version").get().user_version, latestSchema);
      db.exec("PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON; BEGIN;");
      if (version === 30) {
        db.exec("ALTER TABLE mode_runs DROP COLUMN completion_report_json;");
        rebuild(db, "mode_runs", sql => sql.replace(
          "'error', 'blocked'", "'error'",
        ));
      }
      if (version <= 31) {
        rebuild(db, "sessions", sql => sql.replace(
          "mode        TEXT NOT NULL DEFAULT 'agent'",
          "mode TEXT NOT NULL DEFAULT 'agent' CHECK(mode IN ('agent','plan','goal'))",
        ));
      }
      const insert = db.prepare(
        "INSERT INTO models(provider_id,model_id,display_name,updated_at) VALUES ('removed-provider',?,?,1)",
      );
      for (let index = 0; index < 12; index++) insert.run(`saved-${index}`, `Saved model ${index}`);
      db.exec(`PRAGMA user_version=${version}; COMMIT;`);
      models = db.prepare(modelRows).all();
      violations = db.prepare("PRAGMA foreign_key_check").all();
      assert.equal(violations.length, 12);
    } finally {
      db.close();
    }

    for (let launch = 0; launch < 2; launch++) {
      await host.start();
      const listed = await host.call("session.list");
      assert.ok(listed.sessions.some(saved => saved.id === session.id));
      const created = await host.call("session.create", {
        mode: "agent", title: `After upgrade ${launch}`,
      });
      assert.ok(created.session.id);
      await host.stop();
      const upgraded = new DatabaseSync(file, { readOnly: true });
      try {
        assert.equal(upgraded.prepare("PRAGMA user_version").get().user_version, latestSchema);
        assert.deepEqual(upgraded.prepare(modelRows).all(), models);
        assert.deepEqual(upgraded.prepare("PRAGMA foreign_key_check").all(), violations);
      } finally {
        upgraded.close();
      }
    }
    const backup = new DatabaseSync(`${file}.v${version}.bak`, { readOnly: true });
    try {
      assert.equal(backup.prepare("PRAGMA user_version").get().user_version, version);
      assert.deepEqual(backup.prepare(modelRows).all(), models);
    } finally {
      backup.close();
    }
    console.log(`PASS schema ${version} -> ${latestSchema}: handshake, saved/new sessions, restart, model preservation, backup (${profile})`);
  } finally {
    await host.stop();
  }
}

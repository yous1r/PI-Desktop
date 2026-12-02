use super::*;

fn migration_fixture(dir: &Path, source: i64) -> (PathBuf, String) {
    let workspace = dir.join("workspace");
    std::fs::create_dir(&workspace).unwrap();
    let canonical = canonical_project_path(workspace.to_str().unwrap()).unwrap();
    let path = dir.join("pi.sqlite");
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;")
        .unwrap();
    let tx = conn.unchecked_transaction().unwrap();
    tx.execute_batch(SCHEMA_LATEST).unwrap();
    tx.execute_batch(PLAN_APPROVALS_SCHEMA).unwrap();
    tx.execute_batch(crate::session_collaboration::SCHEMA)
        .unwrap();
    tx.execute_batch(WORKTREE_DDL).unwrap();
    // Build the schema as it existed at the source version, without booting
    // the current Host or leaving any of the post-v29 storage in the fixture.
    tx.execute_batch("ALTER TABLE models DROP COLUMN reported_context_window;")
        .unwrap();
    if source < 29 {
        tx.execute_batch("ALTER TABLE sessions DROP COLUMN mode_snapshot_hash;")
            .unwrap();
    } else {
        tx.execute_batch(MODE_RUNS_SCHEMA).unwrap();
    }
    if source == 28 {
        // An already-migrated v28 has the two owners under one project.
        tx.execute(
            "INSERT INTO projects(id,path,name,pinned,created_at,last_opened_at,worktree_setup_command)
             VALUES(10,?1,'Keep',1,1,9,'setup')",
            [&canonical],
        )
        .unwrap();
    } else {
        // A trailing slash is a deterministic spelling alias on all platforms.
        // Unlike an extended-length prefix, the pre-v28 boot repair ignores it.
        tx.execute(
            "INSERT INTO projects(id,path,name,pinned,created_at,last_opened_at,worktree_setup_command)
             VALUES(10,?1,'Keep',0,5,9,NULL),(20,?2,'Duplicate',1,1,4,'setup')",
            params![format!("{canonical}/"), canonical],
        )
        .unwrap();
    }
    let previous_current = if source == 28 { 10 } else { 20 };
    tx.execute(
        "INSERT INTO sessions(id,project_id,title,created_at,updated_at)
         VALUES('keep-session',10,'Keep chat',1,2),('moved-session',?1,'Moved chat',1,2)",
        [previous_current],
    )
    .unwrap();
    tx.execute(
        "INSERT INTO scheduled_tasks(id,project_id,title,prompt,created_at,updated_at)
         VALUES('task',?1,'Saved task','Keep prompt',1,2)",
        [previous_current],
    )
    .unwrap();
    tx.execute(
        "INSERT INTO kv(ns,key,value_json,updated_at) VALUES
         ('app','currentProjectId',?1,1),
         ('projectMemory',?2,'{\"memory\":\"original canonical\"}',1),
         ('projectMemory',?3,'{\"memory\":\"original alias\"}',2)",
        params![
            previous_current.to_string(),
            canonical,
            format!("{canonical}/")
        ],
    )
    .unwrap();
    tx.execute_batch(
        "INSERT INTO turn_queue(id,session_id,principal,input_hash,content,permission_mode,position,created_at)
         VALUES('queued','moved-session','desktop','hash','Keep queue','ask',1,2);",
    )
    .unwrap();
    if source == 29 {
        tx.execute_batch(
            "INSERT INTO mode_snapshots(hash,json,created_at) VALUES('saved-hash','{}','t');
             UPDATE sessions SET mode='review',mode_snapshot_hash='saved-hash' WHERE id='moved-session';
             INSERT INTO mode_runs(id,session_id,mode_id,snapshot_hash,input,stage_id,state,
                                   rounds_completed,tokens_used,max_turns,max_tokens,artifact_paths,created_at,updated_at)
             VALUES('run','moved-session','review','saved-hash','Keep objective','stage','paused',2,19,5,300,'{}',1,2);
             INSERT INTO mode_gate_results(id,run_id,stage_id,gate_index,action,evidence,created_at)
             VALUES(1,'run','stage',0,'run','Keep evidence',2);",
        )
        .unwrap();
    }
    tx.pragma_update(None, "user_version", source).unwrap();
    tx.commit().unwrap();
    (path, canonical)
}

fn schema_version(conn: &Connection) -> i64 {
    conn.pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap()
}

fn stored_paths(conn: &Connection) -> Vec<(i64, String)> {
    conn.prepare("SELECT id,path FROM projects ORDER BY id")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

fn assert_project_owners(conn: &Connection, previous_current: i64) {
    let session_rows = conn
        .prepare("SELECT id,project_id,title FROM sessions ORDER BY id")
        .unwrap()
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap();
    assert_eq!(
        session_rows,
        vec![
            ("keep-session".into(), 10, "Keep chat".into()),
            (
                "moved-session".into(),
                previous_current,
                "Moved chat".into()
            ),
        ]
    );
    assert_eq!(
        conn.query_row(
            "SELECT project_id,prompt FROM scheduled_tasks WHERE id='task'",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
        )
        .unwrap(),
        (previous_current, "Keep prompt".into())
    );
    assert_eq!(
        conn.query_row(
            "SELECT value_json FROM kv WHERE ns='app' AND key='currentProjectId'",
            [],
            |row| row.get::<_, String>(0),
        )
        .unwrap(),
        previous_current.to_string()
    );
}

fn assert_fork_mode_rows(conn: &Connection) {
    let saved: (String, String, String, String, i64, i64, i64, i64, String) = conn
        .query_row(
            "SELECT s.mode,s.mode_snapshot_hash,r.input,r.state,r.rounds_completed,r.tokens_used,
                    r.max_turns,r.max_tokens,g.evidence
             FROM sessions s JOIN mode_runs r ON r.session_id=s.id
             JOIN mode_snapshots sn ON sn.hash=s.mode_snapshot_hash AND sn.hash=r.snapshot_hash
             JOIN mode_gate_results g ON g.run_id=r.id WHERE r.id='run'",
            [],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                    row.get(7)?,
                    row.get(8)?,
                ))
            },
        )
        .unwrap();
    assert_eq!(
        saved,
        (
            "review".into(),
            "saved-hash".into(),
            "Keep objective".into(),
            "paused".into(),
            2,
            19,
            5,
            300,
            "Keep evidence".into()
        )
    );
}

#[test]
fn project_path_upgrade_sources_keep_data_and_per_version_backups() {
    const LATEST: i64 = 36;
    assert_eq!(SCHEMA_VERSION, LATEST);
    for source in 27..=29 {
        let dir = tempfile::tempdir().unwrap();
        let (path, canonical) = migration_fixture(dir.path(), source);
        let alias = format!("{canonical}/");
        let initial_paths = if source == 28 {
            vec![(10, canonical.clone())]
        } else {
            vec![(10, alias.clone()), (20, canonical.clone())]
        };
        let accepted_paths = vec![(10, canonical.clone())];
        let transcript = crate::transcripts::transcript_path(dir.path(), "moved-session").unwrap();
        std::fs::create_dir_all(transcript.parent().unwrap()).unwrap();
        let original_transcript = b"legacy transcript not touched during upgrade\n";
        std::fs::write(&transcript, original_transcript).unwrap();
        let db = Database::open(&path).unwrap();
        assert_eq!(schema_version(db.conn()), LATEST);
        // Inspect persisted rows first: list_projects would lazily repair aliases
        // even without the migration and hide the historically skipped v29 case.
        assert_eq!(stored_paths(db.conn()), accepted_paths, "source v{source}");
        assert_project_owners(db.conn(), 10);
        let project = db.get_project(10).unwrap().unwrap();
        assert_eq!(
            (
                project.name.as_str(),
                project.pinned,
                project.created_at,
                project.last_opened_at
            ),
            ("Keep", true, 1, 9)
        );
        assert_eq!(
            db.conn()
                .query_row(
                    "SELECT worktree_setup_command FROM projects WHERE id=10",
                    [],
                    |row| row.get::<_, String>(0)
                )
                .unwrap(),
            "setup"
        );
        assert_eq!(db.conn().query_row("SELECT content FROM turn_queue WHERE id='queued' AND session_id='moved-session'", [], |row| row.get::<_, String>(0)).unwrap(), "Keep queue");
        for (key, content) in [
            (&canonical, "original canonical"),
            (&alias, "original alias"),
        ] {
            assert_eq!(
                db.kv_get("projectMemory", key).unwrap(),
                Some(serde_json::json!({"memory": content}))
            );
        }
        assert!(!db
            .conn()
            .prepare("PRAGMA foreign_key_check")
            .unwrap()
            .exists([])
            .unwrap());
        assert_eq!(std::fs::read(&transcript).unwrap(), original_transcript);
        if source == 29 {
            assert_fork_mode_rows(db.conn());
        }
        drop(db);
        for step in 27..LATEST {
            let backup = migration_backup_path(&path, step);
            if step < source {
                assert!(
                    !backup.exists(),
                    "v{source} must not produce v{step} backup"
                );
                continue;
            }
            let conn = Connection::open(&backup).unwrap();
            assert_eq!(schema_version(&conn), step);
            if step == source {
                assert_eq!(stored_paths(&conn), initial_paths);
                assert_project_owners(&conn, if source == 28 { 10 } else { 20 });
                if source == 29 {
                    assert_fork_mode_rows(&conn);
                }
            } else {
                assert_eq!(stored_paths(&conn), accepted_paths);
            }
        }
        let backup = migration_backup_path(&path, source);
        let original_backup = std::fs::read(&backup).unwrap();
        let reopened = Database::open(&path).unwrap();
        assert_eq!(schema_version(reopened.conn()), LATEST);
        assert_eq!(stored_paths(reopened.conn()), accepted_paths);
        assert_eq!(std::fs::read(&backup).unwrap(), original_backup);
    }
}

#[test]
fn fork_v29_project_repair_rolls_back_with_elapsed_schema_error_and_retries() {
    let dir = tempfile::tempdir().unwrap();
    let (path, canonical) = migration_fixture(dir.path(), 29);
    let original_paths = vec![(10, format!("{canonical}/")), (20, canonical.clone())];
    let conn = Connection::open(&path).unwrap();
    // The elapsed migration can add the mode_runs columns, then fails on the
    // missing queue. Both those columns and the earlier project repair roll back.
    conn.execute_batch("ALTER TABLE turn_queue RENAME TO held_turn_queue;")
        .unwrap();
    let error = Database::open(&path)
        .err()
        .expect("invalid schema must fail");
    assert!(format!("{error:#}").contains("no such table: turn_queue"));
    assert_eq!(schema_version(&conn), 29);
    assert_eq!(stored_paths(&conn), original_paths);
    assert_project_owners(&conn, 20);
    assert_fork_mode_rows(&conn);
    let elapsed_columns: i64 = conn.query_row(
        "SELECT count(*) FROM pragma_table_info('mode_runs') WHERE name IN ('elapsed_ms','active_since_ms')",
        [],
        |row| row.get(0),
    ).unwrap();
    assert_eq!(elapsed_columns, 0);
    assert!(!migration_backup_path(&path, 30).exists());
    let backup = Connection::open(migration_backup_path(&path, 29)).unwrap();
    assert_eq!(schema_version(&backup), 29);
    assert_eq!(stored_paths(&backup), original_paths);
    drop(backup);
    conn.execute_batch("ALTER TABLE held_turn_queue RENAME TO turn_queue;")
        .unwrap();
    drop(conn);
    let db = Database::open(&path).unwrap();
    assert_eq!(schema_version(db.conn()), SCHEMA_VERSION);
    assert_eq!(stored_paths(db.conn()), vec![(10, canonical)]);
    assert_project_owners(db.conn(), 10);
    assert_fork_mode_rows(db.conn());
    let backup = Connection::open(migration_backup_path(&path, 29)).unwrap();
    assert_eq!(schema_version(&backup), 29);
    assert_eq!(stored_paths(&backup), original_paths);
    assert_project_owners(&backup, 20);
}

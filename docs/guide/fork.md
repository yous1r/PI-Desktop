# Fork behavior and upgrades

[简体中文](../zh-CN/guide/fork.md)

This fork integrates the upstream `v0.24.0` source into its stable `0.24.x`
line. The version identifies the integration, not a publication or qualification
claim. Get the installers that actually exist from the
[fork releases](https://github.com/yous1r/PI-Desktop/releases). The fork's tag
workflow skips the macOS lanes; signed macOS packages from upstream are a
separate release. See the [release runbook](../spec/06-delivery/06-release-runbook.md).

## Upgrade a profile

Keep your data directory and its backups. Rust host-core upgrades SQLite in
place through [schema v36](../spec/03-runtime/04-data-storage.md#schema-27-through-36-upgrade-chain).
Earlier fork builds could stamp v29 before upstream's project-path repair ran;
this upgrade must reconcile those aliases without losing mode runs, sessions,
schedules, or project memory. If migration fails, keep the backup and retry
with a compatible Host; don't lower the version number or reset storage.

## Use the retained Desktop features

- **Personal todos:** Open the profile-wide board from the top toolbar or tray.
  Expand the pinned strip to edit, complete, copy, or delete items. The board
  is separate from the session checklist; saves are confirmed by the Host.
  See the [personal todo decision](../adr/global-floating-personal-todos.md).
- **SSH workspaces and terminals:** Open a remote workspace to prepare its Host
  when needed. Desktop uses its global proxy to download the exact matching
  fork bundle, verifies it, then transfers it over SSH. An upgrade requires
  an idle Host and preserves the existing device and data. Each terminal tab
  owns its initial local or SSH workspace; switching projects doesn't retarget
  it. See [Host preparation](../adr/remote-host-on-demand-preparation.md) and
  [workspace execution](../spec/07-plugins/20-workspace-execution.md).
- **User MCP with a private CA:** Set the PEM CA on the specific HTTPS MCP
  server in its editor. Trust is additive and endpoint-scoped; hostname checks
  remain enabled. Clear the CA to return to default trust. See the
  [private CA decision](../adr/user-mcp-private-ca.md).
- **Modes and Goal:** Mode bundles, stage reports, pause/resume, and elapsed
  time coexist with legacy `mode.md`. An explicit valid `goalBudget` takes
  precedence for a new Goal; otherwise it uses the resolved definition budget.
  A Host-started staged turn, even for Goal, uses at most Accept edits when
  the session is Auto. Explicit user and approval turns still respect all
  narrower ceilings, including LAN turn admission. See the
  [mode decision](../adr/mode-definitions.md) and
  [turn permission ceiling](../adr/turn-permission-ceiling.md).

## Build an integration

Use the [plugin guide](../plugin-development.md), the
[owner-call and managed connection contract](../spec/07-plugins/19-owned-extension-services.md),
and the [workspace backend and MCP placement contract](../spec/07-plugins/20-workspace-execution.md).
A plugin must detect capabilities and may receive only the authority of the
owning session and workspace. Native execution on an SSH Host requires a
separate user grant for that Host and package. Credentials, models and session
persistence remain on Desktop. Do not replay uncertain mutations after a
connection failure.

Use the [split E2E catalogs](../spec/06-delivery/04-e2e-test-plan.md#scenario-catalogs)
for validation commands and the real-platform qualification boundaries.

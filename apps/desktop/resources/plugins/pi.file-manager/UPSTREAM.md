# Vendored File Manager

| Field | Value |
| --- | --- |
| Repository | https://github.com/Tioit-Wang/pi-desktop-plugin-file-manager |
| Source tag | None; pinned upstream main commit |
| Source commit | `6466e52bfd329ba961e81d2537753522ce664fb7` |
| Desktop integration base | `vastsa/PI-Desktop@516814bf519994b2677bc2addbdd9fb93fa51e18` |
| Bundled version | `0.13.0` |
| Distribution | PI-Desktop resource directory; no marketplace artifact is claimed |
| License | MIT; keep Desktop's `LICENSE` and the bundled PDF.js notices |

The upstream view provides document tabs with separate drafts, Git changes,
history and user-initiated sync, loading skeletons, and host-open directory and
file locations. The Desktop edition also supports local tree-to-Composer file
drag via the host's optional synchronous bridge. It preserves internal tree
moves and passes no raw file data to the Composer.

## Execution and upgrade

- `desktop.js` delegates normal workspace calls to `workspace.invoke`.
  `main.js` implements `onWorkspaceInvoke` in a local child or on the SSH
  Host. The host admits the native package by plugin, Host and package digest.
  The native process has the execution account's OS permissions; SDK permissions
  are not an OS sandbox. An unsupported or declined Host retains the scoped
  read-only gateway. Errors after native dispatch are not retried locally.
- Host-selected local attachments use the Desktop entry and its file grant for
  read/save. Workspace entries reject `external: true`. Native remote editor
  detection/launch is disabled; default-app, reveal and HTML actions stay in
  the host-owned file bridge. Remote opens download a copy or use bounded reads.
- The runtime rejects stale workspace/folder writes (including a root change
  during path resolution), preserves case-sensitive root matching on POSIX,
  and retains the upstream Git deadline and mutation metadata fixes.
- Stable `0.13.0` replaces the bundled `0.9.1-pi.2`. Desktop's existing
  registry rule preserves independently installed copies at the same or a
  newer version; it does not downgrade or silently replace a user install.

## Reproducing the resources

1. Export the pinned vendor commit as LF files. The view build used Node
   24.12.0, pnpm 12.8.1 and Vite 5.4.21 with the pinned `views-src` lockfile.
2. Replay `patches/file-manager-directory-location.patch`, then
   `patches/file-manager-composer-drag.patch` against the vendor source. Run
   `pnpm typecheck` and `pnpm build` in `views-src`; copy `views/` from that
   build. Do not hand-edit the generated bundle.
3. Start the runtime from the Desktop integration base above, which already
   applies `patches/file-manager-runtime.patch` (trailing-dot names and bounded
   Git deadlines) to the vendor source. Replay
   `patches/file-manager-workspace.patch` on that Desktop runtime for the
   native entries, manifest and README. Keep all three Git modules, the remote
   helper, the CommonJS marker and license. Do not ship build or QA files.
4. Recompute every resource's byte count and SHA-256. Check the bundled manifest,
   workspace routing, root-aware mutations, Git deadline, theme, directory
   locations and remote read-only fallback against the files Desktop ships.

## Runtime checksums

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `CHANGELOG.md` | 37124 | `5dd1dc141c61e3013c53275bb282b6780dbca2a05c488863c2cc7492e69991cf` |
| `LICENSE` | 1067 | `ebaec3ae096498a39f6b86e3ac8017e39818fb5aaff80b452349f94bc275ec0d` |
| `README.md` | 42863 | `7b6fc98f75fb0e25eff16a978fc36d830e07d11b44457023e449df195e611ce3` |
| `desktop.js` | 956 | `d645620158eec41b5e453edb2f2d9c881dd76bd7880297270d0d1faabb7f7041` |
| `git-batch.js` | 2229 | `6fa41b09313a2e7c2140ad6c2dabfc356b5ba8a6392069a410fbb9268e5f4107` |
| `git-history.js` | 8916 | `02e51c58144dde8152b26737421fcb1d7124dbe71dfa4d0b40a7a8906f1f0f4d` |
| `git-sync.js` | 20845 | `5cd653e600a31b7186c4542d0a70c6a8434c45f342732233af587539dd95b0aa` |
| `main.js` | 155041 | `4b84817248dc191d8f7a818853f326e6444bd8f851888c0c4dd17382caab339d` |
| `manifest.json` | 4637 | `36f2ed37f218a8d347813b0d381622d0abee92b839c20ceab0d8d492edef1813` |
| `package.json` | 25 | `8005a3491db7d92f36ac66369861589f9c47123d3a7c71e643fc2c06168cd45a` |
| `remote-workspace.js` | 4150 | `aa8526fcf30220f58f21b278fc2736de9a1d2abedab9d320462a936add77b79c` |
| `views/assets/index.js` | 6667146 | `cf946ed15b3e632714925f977856e17437bdac4c350abdd039097cb53cb42ba4` |
| `views/assets/pdfjs-LICENSES.txt` | 61789 | `a8b04e2e9022721482079ee5c85b9f05ae129e6a2cfd59ea67f2629a3fc23640` |
| `views/index.html` | 345 | `771fd3d8afdea7fca75ed1f1918c1ce93ad1c87babdb321cfb85e910465cd2c1` |

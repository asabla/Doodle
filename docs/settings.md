# Inspect local settings

Run `doodle config show` for JSON. Add `--project DIR` to resolve the preferences for an existing directory. This inspects policy without starting a service, opening a database or loading any file from that directory. The CLI and local harness can read the same result. The [server](serve.md) resolves settings on startup and omits private paths from browser responses.

## Precedence

Later sources override earlier preferences. Every supplied value must be valid, even if a later source replaces it.

1. Version 1 defaults use offline mode, two workers, 64 MiB per input and a data directory named `data` under the installation settings directory.
2. User preferences live in `preferences.conf` under `doodle` in the OS user configuration directory. On Linux this is normally `~/.config/doodle`. On macOS use `~/Library/Application Support/doodle`.
3. Project preferences live **in that same installation directory**. Use the filename from `localFile` in the JSON. It uses a SHA-256 digest of the absolute directory path after resolving links. A new path has no override. A replacement at the same path can inherit preferences. Never use this key to authorize an operation.
4. Environment variables override the files.
5. Command options override the environment. These options apply to the current invocation.

| Name | Environment | Option | Values |
| --- | --- | --- | --- |
| workers | DOODLE_WORKERS | --workers | 1 through 32 |
| inputMiB | DOODLE_INPUT_MIB | --input-mib | 1 through 4096 |
| offline | DOODLE_OFFLINE | --offline | true or false |
| dataDir | DOODLE_DATA_DIR | --data-dir | Absolute path, user settings only in files |

Create the installation directory with mode 0700. Use regular files with mode 0600, at most 16 KiB. Start with `version=1`. Enter one setting per line. For example, a local project override can read as follows.

```text
version=1
workers=1
inputMiB=32
offline=true
```

## Restricted inspection

A project with no local override always uses offline mode, even with `--offline false`. Use `--restricted` to ignore an existing project override and force offline mode. A project override cannot select a machine path or request online mode. No preference grants file tree, worker or provider access. These capabilities are unavailable in this build. Store credentials separately. Configuration errors omit supplied values. The effective data path is private to the local owner.

Run `doodle config revoke --project DIR` to remove that local override. The next lookup starts restricted. Run `doodle config reset` to remove user preferences only. Neither command changes project contents or environment variables. There are no persistent permission grants or active worker sessions to revoke in this build.

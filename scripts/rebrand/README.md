# Rename rules

Codepit tracks an upstream codebase. These scripts keep the naming consistent.

- `transform.mjs`: the naming rules.
- `apply.mjs`: applies them to a checkout, drops upstream-only files and copies `overlay/`.
- `catalogs.mjs`: carries translations over when English text is renamed.
- `sync-upstream.sh`: brings in upstream changes. Add the remote once with `git remote add upstream <url>`.
- `upstream-commit`: the last upstream commit that was brought in.

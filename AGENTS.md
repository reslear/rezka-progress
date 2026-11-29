# Repository instructions

- Keep this extension dependency-free and build-free unless the task explicitly requires otherwise.
- When changing extension code, update `version` in `manifest.json` using semantic versioning: patch for fixes and other backward-compatible changes, minor for backward-compatible features, and major for breaking changes. Increment once per change and reset lower components when increasing minor or major. Documentation-only changes do not require a version bump.
- Run `node --test extension.test.mjs` for changes to data, parsing or messaging.
- Never commit browsing history, account comparison files, backups, cookies, tokens or signed media URLs.
- Do not add automatic crawling of title pages or retries after HTTP 403/429.
- Preserve compatibility with existing storage and backup formats.

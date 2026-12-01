# Repository instructions

- Keep this extension dependency-free and build-free unless the task explicitly requires otherwise.
- When changing extension code, increment `version` in `manifest.json` once per change. Use a patch increment for fixes, UI refinements, and routine backward-compatible features. Reserve minor increments for substantial backward-compatible functionality and major increments for breaking changes. Reset lower components when increasing minor or major. Documentation-only changes do not require a version bump.
- Document user-visible features, fixes, and other notable changes in Russian in `CHANGELOG.md` as part of each change. Group entries by date and version, keep the newest first, and consolidate small related changes into a concise description of the final result. Use clear, brief wording and emoji in category headings.
- Run `python3 scripts/update-build-info.py` after changing extension code and after committing or switching commits, so the unpacked extension records the version, update time and local Git commit. The generated `build-info.json` is local and must not be committed; release packaging embeds the release commit separately.
- Run `node --test extension.test.mjs` for changes to data, parsing or messaging.
- Never commit browsing history, account comparison files, backups, cookies, tokens or signed media URLs.
- Do not add automatic crawling of title pages or retries after HTTP 403/429.
- Preserve compatibility with existing storage and backup formats.

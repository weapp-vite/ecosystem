# AGENTS Guidelines (Global Baseline)

<!-- agents-generated: v1 -->
<!-- source: document:AGENTS.md; manifest-version: 1; generator-version: 1 -->

## Local Overlay

- If `AGENTS.local.md` exists in this project or directory, read it after this file and apply its project-specific additions.
- Keep generated `AGENTS.md` files managed by the repository tooling; put user-owned custom rules in `AGENTS.local.md`.

- Apply the nearest directory's guidance before these defaults. Bundlers own build output writes. Rebuild changed dependencies consumed from `dist` before direct downstream validation.
- Treat the target mini-program host as authoritative; an environment failure is not a pass. Reproduce issues with the user's input, not a substitute.
- Before E2E, get any required sandbox escalation and acquire the machine lease. Preserve credentials, manually opened projects, and resources you do not own.
- Do not push, approve CI, merge, release, or deploy without authorization. A maintainer must manually merge an official release PR.
- Write new JSDoc in Chinese. Default to Chinese for GitHub-facing text and keep private data and machine-specific paths out of public artifacts.

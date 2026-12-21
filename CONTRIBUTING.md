# Contributing to Riff

**English** · [Русский](CONTRIBUTING.ru.md) · [Home](README.md)

## Reproduce a problem

[Open an issue](https://github.com/kslive/riff/issues/new) with the Riff version, OS, form factor, provider and the shortest steps that reproduce the problem. Include the expected and actual result. For a problem with an agent, mention whether the same task works in its CLI.

Use a sample project. Remove names, chat content, local paths and invitation codes from logs and screenshots. Report security issues through the [private channel](SECURITY.md).

## Run locally

Use Node.js 24, npm, stable Rust and Python 3. Start with the fictional workspace if you only need the interface.

```sh
git clone https://github.com/kslive/riff.git
cd riff
npm ci --ignore-scripts
npm test
open out/design.html
cargo test --locked
```

| Area | Source | Useful check |
| --- | --- | --- |
| Agent discovery, chat, shell, files | `src/host` | `cargo build --locked` then `python3 test/agent_discovery.py` and `python3 test/network.py` |
| UI and responsive layouts | `ui` | `npx playwright install chromium webkit` then `npm run test:ui` |
| Desktop and phone bridges | `mac`, `android` | [Native build instructions](docs/guide.md#build-from-source) |
| Progress storage and history across devices | `src/host/journal`, `src/host/snapshot.rs`, `ui` | `npm run test:progress` with both browser engines installed |
| Sidebar folder sync | `ui/folder-state.js`, `src/host/preferences.rs` | `npm run test:folders` with both browser engines installed |
| Agent tools | `agents`, `examples` | `npm run test:live` with both browser engines installed |
| Updates and release gallery | `src/ota`, `scripts`, `docs/release` | [Rebuild the gallery](docs/updates.md#rebuild-the-release-page) |

Keep test profiles and signing material outside the checkout. The development build does not require the project’s release key. Install a development APK on a separate emulator if you already use the release version.

## Send a change

Make a focused branch, add a regression test when appropriate and describe the behavior you verified in the pull request. Run `cargo fmt --check` and `cargo clippy --locked --all-targets -- -D warnings` for Rust changes. Use demo data for UI screenshots and keep the English and Russian documentation in sync.

Riff’s original work uses the [MIT License](LICENSE). Preserve [third-party notices](docs/notices.md) and credit any new dependencies.

# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](https://semver.org/).

## [Unreleased]

### Planned

- Image and file inputs for the gateway.
- A second gateway implementation that reuses the same ledger format.
- A longer, verifiable price history.

## [0.2.0] - 2026-12-28

### Added

- Budget keys for any OpenAI-compatible client, including streaming and tools.
- Compatibility test with the official OpenAI Python SDK.
- A second, independent ledger verifier written in Python.
- A daily index job that publishes `docs/index.json` and `docs/history.json`.
- README artwork, screenshots and a browser demo.

### Changed

- The gateway now signs holds for budget keys and settles only the metered cost.
- The ledger specification was tightened around nonces, expiry and replay.
- The site is rendered from the same index that the daily job publishes.

### Fixed

- Prompt cost is bounded in one place before a request is sent.
- Bad ledger entries report their position instead of failing silently.
- Streamed answers are parsed without buffering the whole response.

## [0.1.0] - 2026-12-24

### Added

- Price index over the public OpenRouter model catalogue.
- Ed25519 wallets and a SHA-256 hash-chained ledger with genesis, transfer,
  hold, settle and release entries.
- Unit tests for the ledger invariants and the first test vectors.
- A minimal gateway with a demo mode and a local site.

[Unreleased]: https://github.com/xavier34s/ai-token/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/xavier34s/ai-token/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/xavier34s/ai-token/releases/tag/v0.1.0

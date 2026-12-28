# Security

## Supported versions

The project is experimental. Security fixes are applied to the `main` branch.

## Reporting a vulnerability

Do not open a public issue. Send a short report to the maintainer through the
contact details on the GitHub profile [@xavier34s](https://github.com/xavier34s)
or open a private security advisory on the repository.

Include:

- the affected component (`docs/ait.js`, the gateway, the index job),
- a minimal reproduction,
- the impact you believe it has,
- the version or commit you tested.

You will get an acknowledgement as soon as possible. Please give a reasonable
window for a fix before publishing details.

## Threat model

The ledger proves that a charge matches the tokens and the published price. It
does **not** prove that the gateway reported the token counts honestly. The
gateway is the operator; anyone can verify its ledger after the fact.

- **Private keys** live in the wallet or are generated locally for the demo. Do
  not use demo keys for anything of value. Only public keys and signatures are
  committed in `data/demo/ledger.jsonl`.
- **Budget keys** are bearer tokens for the local gateway. Treat them like
  passwords and do not expose the gateway to the internet.
- **OpenRouter keys** are read by the gateway or the browser and are sent only
  to OpenRouter. The site does not store them.
- **Replay and reordering** are rejected by the hash chain, monotonic nonces and
  the `prev` link. See `spec/README.md` for the exact rules.

## Secrets in the repository

`data/demo/ledger.jsonl` contains public keys and signatures only. The demo
operator and issuer keys are generated locally when you run the demo and are not
committed.

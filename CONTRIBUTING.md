# Contributing

Thanks for taking a look. The project is small and the rules are short.

## Development

Requires Node 22.9 or newer. There are no runtime dependencies.

```bash
git clone https://github.com/xavier34s/ai-token
cd ai-token
npm test
```

Useful commands:

| Command | What it does |
|---|---|
| `npm test` | Runs the unit and gateway tests |
| `npm run site` | Serves `docs/` on http://127.0.0.1:8095 |
| `npm run gateway:demo` | Starts the gateway with canned answers |
| `npm run index` | Rebuilds `docs/index.json` from OpenRouter |
| `npm run bench` | Measures gateway overhead and ledger throughput |

The Python checks are optional but recommended:

```bash
pip install cryptography openai
python spec/verify.py --vectors
python tests/openai_sdk.py
```

## Pull requests

- Keep commits focused and write the message in the imperative mood.
- Add or update a test for behaviour changes.
- Run `npm test` before pushing.
- Do not commit `.env`, keys, tokens or generated `data/live/` files.
- Keep the ledger format backwards compatible unless the change is deliberate;
  update `spec/README.md` and `spec/vectors.json` in the same pull request.

## Style

- Plain JavaScript, ES modules, no build step.
- Two-space indentation, single quotes, semicolons.
- Prefer small functions with explicit inputs over configuration objects.
- Comments explain *why*, not *what*.

## Reporting a bug

Open an issue with the Node version, the command you ran and the smallest
reproduction you can produce. If the bug involves a ledger, attach the JSONL
file if it contains no secrets.

## Security

Do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).

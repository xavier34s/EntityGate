# Roadmap

The project is a working prototype. These are the next steps, in order.

## 0.3

- **Image and file inputs.** Count image tokens with the same rules as text and
  extend the ledger entry types only where necessary.
- **Multiple gateways.** Let a wallet hold budgets at more than one gateway and
  verify both ledgers with the same code.
- **Better index history.** Store the daily index in a compact, verifiable form
  and publish a chart that can be checked against the raw entries.

## 0.4

- **Published package.** Turn the browser/Node library into an npm package with
  types and a stable entry point.
- **Provider adapters.** One interface for OpenRouter and a second provider so
  the price index and the gateway are not tied to a single catalogue.
- **Operational docs.** A short guide for running a gateway with a process
  manager, log rotation and a read-only ledger endpoint.

## Later

- A read-only explorer for ledgers and price history.
- A second gateway implementation in another language that passes the same
  vectors.
- Benchmark suite with reproducible hardware notes.

## Not planned

- A blockchain, a token sale or a market for AIT. The unit is an accounting
  device, not an asset.
- A central account system. Each gateway keeps its own ledger.

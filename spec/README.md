# AIT ledger specification

Network `ait-testnet-1`. The reference implementation is [`docs/ait.js`](../docs/ait.js). [`verify.py`](verify.py) is a
second implementation, written from this text and sharing no code with it. Both must agree on every case in
[`vectors.json`](vectors.json), and CI checks that they do.

## Amounts

All amounts are whole numbers of micro-AIT, from 0 to 2^53 - 1. 1 AIT = 1,000,000 micro-AIT.

## Canonical JSON

Hashes and signatures cover a canonical text: object keys sorted, no spaces, strings and numbers written as
ECMAScript `JSON.stringify` writes them, encoded as UTF-8.

## Keys

Keys are Ed25519. An address is `ait1` followed by the first 40 hex digits of `SHA-256("address:" + public key in hex)`.
A signed entry is `{ body, pub, sig }`. The signature covers `"ait-testnet-1\n" + canonical(body)`.

## Links

The ledger is a list of links `{ seq, prev, ts, id, hash, entry }`.

| Field | Value |
|---|---|
| `seq` | Position in the list, from 0 |
| `prev` | `hash` of the link before, 64 zeros for the first |
| `ts` | Milliseconds since 1970, never smaller than in the link before |
| `id` | `SHA-256(canonical(body))` |
| `hash` | `SHA-256(canonical({ seq, prev, ts, entry }))` |

## Entries

| Type | Signed by | Body | Effect |
|---|---|---|---|
| `genesis` | issuer | `supply` | Creates all units. First entry, and only the first |
| `transfer` | `from` | `from, to, amount, nonce` | Moves `amount` |
| `hold` | `from` | `from, gateway, model, request, max, nonce, expires` | Sets `max` aside for one request. `request` is the SHA-256 of the request body |
| `settle` | the hold's `gateway` | `hold, in, out, inUsd, outUsd, aitUsd, amount` | Pays `amount` to the gateway, the rest goes back |
| `release` | the hold's `from` | `hold` | Returns the hold, only when `ts > expires` |

- `amount` and `max` are above zero and covered by the balance. Only a `settle` may be for zero.
- `nonce` counts the transfers and holds of an address, from 0, without gaps.
- `hold` in `settle` and `release` is the `id` of an open hold. Each hold is closed once.
- `settle` must satisfy `amount = min(max, ceil((in * inUsd + out * outUsd) / aitUsd - 1e-9))` in IEEE 754 double
  precision. Prices are US dollars per million tokens.

An entry that breaks a rule is refused and changes nothing. After every link, all balances plus all open holds add up to
the supply.

## What a valid ledger proves, and what it does not

It proves that nobody spent AIT without the key, that no unit was created or lost, that every charge follows from the
stated tokens and prices, that no charge is above what its payer signed, and that no past entry was edited on its own.

It does not prove that the gateway counted the tokens correctly, or that the operator has not replaced the whole history
with another one. To detect the second, keep the latest `hash` and check that a later export still contains it:

```bash
python spec/verify.py data/live/ledger.jsonl --contains <hash>
```

With budget keys the gateway also holds the payer's wallet, so there the signatures protect against edits after the
fact, not against the operator.

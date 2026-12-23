"""Independent check of an AIT ledger, written from spec/README.md. Shares no code with docs/ait.js.

    pip install cryptography
    python spec/verify.py data/live/ledger.jsonl [--contains HASH]
    python spec/verify.py --vectors
"""
import hashlib
import json
import math
import re
import sys
from decimal import Decimal
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

NETWORK, MAX_INT = "ait-testnet-1", 2**53 - 1


class Invalid(Exception):
    pass


def need(ok, why):
    if not ok:
        raise Invalid(why)


def number(x):
    """A number the way ECMAScript writes it."""
    if isinstance(x, int):
        return str(x)
    if x == 0:
        return "0"
    if 1e-6 <= abs(x) < 1e21:
        s = format(Decimal(repr(x)), "f")
        return s.rstrip("0").rstrip(".") if "." in s else s
    sign, digits, exp = Decimal(repr(x)).normalize().as_tuple()
    d, e = "".join(map(str, digits)), exp + len(digits) - 1
    return ("-" if sign else "") + d[0] + ("." + d[1:] if d[1:] else "") + ("e+" if e > 0 else "e") + str(e)


def canonical(v):
    if isinstance(v, dict):
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + canonical(v[k]) for k in sorted(v)) + "}"
    if isinstance(v, list):
        return "[" + ",".join(map(canonical, v)) + "]"
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return number(v)
    return json.dumps(v, ensure_ascii=False)


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


def whole(n, low=0):
    return isinstance(n, int) and not isinstance(n, bool) and low <= n <= MAX_INT


def price(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x > 0


def address(a):
    return isinstance(a, str) and re.fullmatch(r"ait1[0-9a-f]{40}", a)


def check(links):
    """Raises Invalid at the first bad link. Returns balances and open holds."""
    balances, nonces, holds, supply, prev, time = {}, {}, {}, 0, "0" * 64, 0
    for seq, link in enumerate(links):
        try:
            entry, ts = link["entry"], link["ts"]
            b = entry["body"]
            need(whole(ts) and ts >= time, "time")
            try:
                Ed25519PublicKey.from_public_bytes(bytes.fromhex(entry["pub"])).verify(bytes.fromhex(entry["sig"]), (NETWORK + "\n" + canonical(b)).encode())
            except (InvalidSignature, ValueError):
                raise Invalid("signature")
            signer, kind = "ait1" + sha("address:" + entry["pub"])[:40], b["type"]
            need((seq == 0) == (kind == "genesis"), "genesis")
            if kind == "genesis":
                need(whole(b["supply"], 1), "supply")
                supply = balances[signer] = b["supply"]
            elif kind in ("transfer", "hold"):
                n = b["amount"] if kind == "transfer" else b["max"]
                need(b["from"] == signer, "signer")
                need(whole(b["nonce"]) and b["nonce"] == nonces.get(signer, 0), "nonce")
                need(whole(n, 1), "amount")
                need(balances.get(signer, 0) >= n, "balance")
                if kind == "transfer":
                    need(address(b["to"]), "address")
                else:
                    need(address(b["gateway"]) and isinstance(b["model"], str) and isinstance(b["request"], str), "hold")
                    need(whole(b["expires"]) and b["expires"] > ts, "expires")
                    holds[sha(canonical(b))] = b
                nonces[signer] = b["nonce"] + 1
                balances[signer] -= n
                if kind == "transfer":
                    balances[b["to"]] = balances.get(b["to"], 0) + n
            elif kind == "settle":
                h = holds.get(b["hold"])
                need(h, "hold")
                need(h["gateway"] == signer, "signer")
                need(whole(b["in"]) and whole(b["out"]) and price(b["inUsd"]) and price(b["outUsd"]) and price(b["aitUsd"]), "usage")
                due = math.ceil((b["in"] * b["inUsd"] + b["out"] * b["outUsd"]) / b["aitUsd"] - 1e-9)
                need(b["amount"] == min(h["max"], due), "charge")
                del holds[b["hold"]]
                balances[signer] = balances.get(signer, 0) + b["amount"]
                balances[h["from"]] += h["max"] - b["amount"]
            elif kind == "release":
                h = holds.get(b["hold"])
                need(h, "hold")
                need(h["from"] == signer, "signer")
                need(ts > h["expires"], "expires")
                del holds[b["hold"]]
                balances[signer] += h["max"]
            else:
                raise Invalid("type")
            need(link["seq"] == seq and link["prev"] == prev and link["id"] == sha(canonical(b)), "link")
            need(link["hash"] == sha(canonical({"seq": seq, "prev": prev, "ts": ts, "entry": entry})), "hash")
            need(sum(balances.values()) + sum(h["max"] for h in holds.values()) == supply, "supply")
        except (KeyError, TypeError, AttributeError) as e:
            raise Invalid(f"entry {seq}: malformed ({e!r})")
        except Invalid as e:
            raise Invalid(f"entry {seq}: {e}")
        prev, time = link["hash"], ts
    return balances, holds


def vectors():
    cases = json.loads(Path(__file__).with_name("vectors.json").read_text(encoding="utf-8"))
    for c in cases["numbers"]:
        assert number(json.loads(c)) == c, c
    for c in cases["ledgers"]:
        try:
            check(c["links"])
            result = None
        except Invalid as e:
            result = int(re.match(r"entry (\d+)", str(e))[1])
        assert result == c["fails"], f"{c['name']}: expected {c['fails']}, got {result}"
    print(f"{len(cases['ledgers'])} ledgers and {len(cases['numbers'])} numbers agree")


if __name__ == "__main__":
    args = sys.argv[1:]
    if args == ["--vectors"]:
        vectors()
    elif len(args) == 1 or (len(args) == 3 and args[1] == "--contains"):
        links = [json.loads(line) for line in Path(args[0]).read_text(encoding="utf-8").splitlines() if line]
        try:
            _, holds = check(links)
        except Invalid as e:
            sys.exit(f"INVALID  {e}")
        if len(args) == 3 and args[2] not in {link["hash"] for link in links}:
            sys.exit("INVALID  this history does not contain the given hash")
        print(f"valid    {len(links)} entries, {len(holds)} open holds, latest hash {links[-1]['hash'] if links else 'none'}")
    else:
        sys.exit(__doc__)

"""The official OpenAI client against the demo gateway, then the ledger it leaves behind against spec/verify.py.

    pip install openai cryptography
    python tests/openai_sdk.py
"""
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import openai

ROOT, PORT = Path(__file__).resolve().parent.parent, "8799"
MODEL = "anthropic/claude-opus-5.6"
with tempfile.TemporaryDirectory() as data:
    env = {**os.environ, "PORT": PORT, "AIT_DATA": data, "AIT_GATEWAY": f"http://127.0.0.1:{PORT}"}
    gateway = subprocess.Popen(["node", "gateway/server.mjs", "--demo"], cwd=ROOT, env=env)
    try:
        for _ in range(100):
            try:
                urllib.request.urlopen(env["AIT_GATEWAY"] + "/v1/gateway")
                break
            except OSError:
                time.sleep(0.1)
        budget = lambda *a: subprocess.run(["node", "gateway/budget.mjs", *a], cwd=ROOT, env=env, check=True, capture_output=True, text=True).stdout
        key = re.search(r"ait-\w+", budget("add", "sdk", "1"))[0]
        client = openai.OpenAI(base_url=env["AIT_GATEWAY"] + "/v1", api_key=key, max_retries=0)
        ask = {"model": MODEL, "messages": [{"role": "user", "content": "Hello"}], "max_tokens": 100}
        tools = [{"type": "function", "function": {"name": "get_time", "parameters": {"type": "object", "properties": {}}}}]

        assert MODEL in {m.id for m in client.models.list()}
        assert client.chat.completions.create(**ask).choices[0].message.content.startswith("Demo answer")
        with client.chat.completions.create(**ask, stream=True) as stream:
            assert "".join(c.choices[0].delta.content or "" for c in stream if c.choices).startswith("Demo answer")
        assert client.chat.completions.create(**ask, tools=tools).choices[0].message.tool_calls[0].function.name == "get_time"
        with client.chat.completions.create(**ask, tools=tools, stream=True) as stream:
            assert [c.choices[0].delta.tool_calls[0].function.name for c in stream if c.choices and c.choices[0].delta.tool_calls] == ["get_time"]
        try:
            client.chat.completions.create(**{**ask, "max_tokens": 1_000_000})
            raise AssertionError("the budget did not hold")
        except openai.APIStatusError as e:
            assert e.status_code == 402 and e.code == "insufficient_quota", e
        report = budget("list")
        assert "in 4 requests" in report and MODEL in report, report
        print(report + budget("remove", "sdk"), end="")
    finally:
        gateway.terminate()
        gateway.wait()
    subprocess.run([sys.executable, ROOT / "spec/verify.py", Path(data) / "ledger.jsonl"], check=True)
print("OpenAI client ok")

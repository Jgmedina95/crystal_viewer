#!/usr/bin/env python3
"""Test Prime Inference streaming - generates a CIF file token by token."""
import json, urllib.request, sys, os

config_path = os.path.expanduser("~/.prime/config.json")
with open(config_path) as f:
    config = json.load(f)

key = config["api_key"]
url = "https://api.pinference.ai/api/v1/chat/completions"

body = json.dumps({
    "model": "openai/gpt-4.1-nano",
    "stream": True,
    "messages": [
        {
            "role": "system",
            "content": "You are a computational crystallographer. Output ONLY raw CIF file content. No markdown, no code fences, no explanation. Start directly with data_"
        },
        {
            "role": "user",
            "content": "Generate a valid CIF file for YCd (yttrium cadmium) crystal structure with space group P1, cubic cell a=b=c=3.757 angstroms, alpha=beta=gamma=90, Y at (0,0,0) and Cd at (0.5,0.5,0.5). Output ONLY the raw CIF."
        }
    ]
}).encode()

req = urllib.request.Request(url, data=body, headers={
    "Content-Type": "application/json",
    "Authorization": f"Bearer {key}",
    "User-Agent": "prime-cli/0.5.40",
    "Accept": "text/event-stream"
})

print("Calling Prime Inference (gpt-4.1-nano)...")
print(f"URL: {url}")
print(f"Key: {key[:10]}...{key[-4:]}")
print()

try:
    resp = urllib.request.urlopen(req)
except urllib.error.HTTPError as e:
    print(f"HTTP Error {e.code}: {e.reason}")
    print(e.read().decode())
    sys.exit(1)

with resp:
    for raw_line in resp:
        line = raw_line.decode("utf-8").strip()
        if line.startswith("data: ") and line != "data: [DONE]":
            try:
                chunk = json.loads(line[6:])
                token = chunk["choices"][0]["delta"].get("content", "")
                if token:
                    sys.stdout.write(token)
                    sys.stdout.flush()
            except (json.JSONDecodeError, KeyError, IndexError):
                pass

print("\n\nDone!")

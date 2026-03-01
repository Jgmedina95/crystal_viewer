#!/usr/bin/env python3
"""Quick check: are input and output CIFs from step 0 identical?"""
import subprocess, json, re

def run(args):
    r = subprocess.run(["prime"] + args, capture_output=True, text=True, timeout=60)
    return r.stdout

raw = run(["rl", "rollouts", "bqi2jf8r6ty4j0m9ejcadlw9", "-s", "0", "-n", "1"])
data = json.loads(raw, strict=False)
sample = data["samples"][0]

msgs = json.loads(sample["prompt"], strict=False)
user = [m for m in msgs if m["role"] == "user"][0]["content"]

comp = json.loads(sample["completion"], strict=False)
asst = [m for m in comp if m["role"] == "assistant"][0]["content"]

def extract(text):
    am = re.search(r"<\|answer_start\|>(.*?)(?:<\|answer_end\|>|$)", text, re.DOTALL)
    st = am.group(1) if am else text
    m = re.search(r"(data_\S+.*?)(?:\n\n\n|\Z)", st, re.DOTALL)
    return m.group(1).strip() if m else None

ic = extract(user)
oc = extract(asst)
print(f"Input CIF: {len(ic.split(chr(10))) if ic else 0} lines")
print(f"Output CIF: {len(oc.split(chr(10))) if oc else 0} lines")
print(f"Input == Output: {ic == oc}")

if ic and oc and ic != oc:
    il = ic.split("\n")
    ol = oc.split("\n")
    for i, (a, b) in enumerate(zip(il, ol)):
        if a != b:
            print(f"First diff at line {i}:")
            print(f"  IN:  {a}")
            print(f"  OUT: {b}")
            break
elif ic and oc:
    print("Completely identical content")

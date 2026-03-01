#!/usr/bin/env python3
"""
Replay rollouts from a Prime RL training run as a conversation.

Prints the extracted CIF blocks (input & output) from each rollout sample
so the terminal watcher can detect them and auto-open in MatterViz.

Usage:
    python3 fetch_rollouts.py [RUN_ID] [--steps 0,50,100] [--samples 1]
"""
import subprocess, json, sys, re, os, time, argparse

DEFAULT_RUN_ID = "bqi2jf8r6ty4j0m9ejcadlw9"
DEFAULT_STEPS = [0, 50, 100]
DEFAULT_SAMPLES = 1
PAUSE_BETWEEN_CIFS = 3  # seconds — gives terminal watcher time to detect & open
LINE_DELAY = 0.05        # seconds between lines when streaming


def run_prime(args: list[str]) -> str:
    """Run a prime CLI command and return stdout."""
    result = subprocess.run(
        ["prime"] + args,
        capture_output=True, text=True, timeout=60
    )
    if result.returncode != 0:
        sys.stderr.write(f"[ERROR] prime {' '.join(args)}: {result.stderr[:200]}\n")
        return ""
    return result.stdout


def parse_messages(raw_str: str) -> list[dict]:
    """Parse a JSON messages array from prompt or completion field."""
    try:
        msgs = json.loads(raw_str, strict=False)
        if isinstance(msgs, list):
            return msgs
    except (json.JSONDecodeError, TypeError):
        pass
    return []


def extract_cif_from_text(text: str) -> str | None:
    """Extract a CIF block from text."""
    answer_match = re.search(
        r'<\|answer_start\|>(.*?)(?:<\|answer_end\|>|$)', text, re.DOTALL
    )
    search_text = answer_match.group(1) if answer_match else text
    cif_match = re.search(r'(data_\S+.*?)(?:\n\n\n|\Z)', search_text, re.DOTALL)
    if cif_match:
        return cif_match.group(1).strip()
    return None


def get_user_content(prompt_str: str) -> str:
    """Extract the user message content from prompt."""
    msgs = parse_messages(prompt_str)
    for msg in msgs:
        if msg.get("role") == "user":
            return msg.get("content", "")
    return prompt_str


def get_assistant_content(completion_str: str) -> str:
    """Extract the assistant message content from completion."""
    msgs = parse_messages(completion_str)
    for msg in msgs:
        if msg.get("role") == "assistant":
            return msg.get("content", "")
    return completion_str


def stream_cif(cif_text: str, delay: float = LINE_DELAY):
    """Stream a CIF block line-by-line, like an LLM would output it.
    Each line is a separate flush so the terminal watcher sees chunks."""
    lines = cif_text.split('\n')
    for line in lines:
        # Write character-by-character for first few chars, then rest of line
        # This mimics token-level streaming that test_prime.py does
        sys.stdout.write(line + '\n')
        sys.stdout.flush()
        time.sleep(delay)


def extract_material_name(cif_text: str) -> str:
    """Get the material name from data_ header."""
    m = re.search(r'data_(\S+)', cif_text)
    return m.group(1) if m else "unknown"


def main():
    parser = argparse.ArgumentParser(description="Replay RL rollouts as conversations")
    parser.add_argument("run_id", nargs="?", default=DEFAULT_RUN_ID, help="RL run ID")
    parser.add_argument("--steps", "-s", default=None,
                        help="Comma-separated steps to show (default: 0,50,100)")
    parser.add_argument("--samples", "-n", type=int, default=DEFAULT_SAMPLES,
                        help="Samples per step (default: 1)")
    parser.add_argument("--delay", "-d", type=float, default=LINE_DELAY,
                        help=f"Delay between lines when streaming (default: {LINE_DELAY}s)")
    parser.add_argument("--pause", "-p", type=float, default=PAUSE_BETWEEN_CIFS,
                        help=f"Seconds to pause after each CIF (default: {PAUSE_BETWEEN_CIFS})")
    args = parser.parse_args()

    run_id = args.run_id
    n_samples = args.samples
    pause = args.pause
    delay = args.delay

    # Get available steps
    progress_raw = run_prime(["rl", "progress", run_id])
    if not progress_raw:
        print("Failed to get progress. Check run ID.")
        return

    progress = json.loads(progress_raw)
    available_steps = progress.get("steps_with_samples", [])

    if args.steps:
        steps = [int(s) for s in args.steps.split(",")]
        steps = [s for s in steps if s in available_steps]
    else:
        steps = [s for s in DEFAULT_STEPS if s in available_steps]
        if not steps:
            steps = available_steps[:3]

    print(f"RL Rollout Replay | Run: {run_id}")
    print(f"Steps: {steps} | Samples/step: {n_samples}")
    print()
    sys.stdout.flush()

    total_shown = 0

    for step in steps:
        raw = run_prime(["rl", "rollouts", run_id, "-s", str(step), "-n", str(n_samples)])
        if not raw:
            continue

        try:
            data = json.loads(raw, strict=False)
        except json.JSONDecodeError:
            continue

        samples = data.get("samples", [])

        for i, sample in enumerate(samples):
            reward = sample.get("reward", "N/A")
            reward_str = f"{reward:.4f}" if isinstance(reward, (int, float)) else str(reward)

            # Extract CIFs
            user_content = get_user_content(sample.get("prompt", ""))
            assistant_content = get_assistant_content(sample.get("completion", ""))
            input_cif = extract_cif_from_text(user_content)
            output_cif = extract_cif_from_text(assistant_content)

            material = extract_material_name(input_cif) if input_cif else "?"

            # Diagnostic: show what we extracted
            in_lines = len(input_cif.split('\n')) if input_cif else 0
            out_lines = len(output_cif.split('\n')) if output_cif else 0
            sys.stderr.write(f"[DEBUG] input CIF: {in_lines} lines, output CIF: {out_lines} lines\n")
            if input_cif:
                sys.stderr.write(f"[DEBUG] input starts: {input_cif[:80]}...\n")
            if output_cif:
                sys.stderr.write(f"[DEBUG] output starts: {output_cif[:80]}...\n")

            # --- Brief header ---
            print(f"Step {step} | Sample {i} | {material} | Reward: {reward_str}")
            sys.stdout.flush()
            time.sleep(0.5)

            # --- Stream the INPUT CIF (clean, isolated) ---
            if input_cif:
                print(f"Input structure:")
                sys.stdout.flush()
                time.sleep(0.5)
                stream_cif(input_cif, delay=delay)
                time.sleep(0.3)
                # Non-CIF text after block triggers watcher detection
                print(f"End of input CIF.")
                print(f"---")
                sys.stdout.flush()
                time.sleep(pause)

            # --- Stream the OUTPUT CIF (clean, isolated) ---
            if output_cif:
                print(f"Relaxed structure (reward {reward_str}):")
                sys.stdout.flush()
                time.sleep(0.5)
                stream_cif(output_cif, delay=delay)
                time.sleep(0.3)
                # Non-CIF text after block triggers watcher detection
                print(f"End of output CIF.")
                print(f"---")
                sys.stdout.flush()
                time.sleep(pause)

            total_shown += 1
            print()

    print(f"Done. Showed {total_shown} rollout(s) across {len(steps)} step(s).")


if __name__ == "__main__":
    main()

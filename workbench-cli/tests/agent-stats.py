"""Check prompt attribution and deduplication across agent transcript formats."""

import json
import runpy
import shutil
import subprocess
import tempfile
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "helpers/agent-stats.py"
M = 1_000_000


def record(kind, ts, content, stop=None, **extra):
    message = {"content": content}
    if kind == "assistant":
        message.update(model="claude-opus-5-5", usage={}, stop_reason=stop)
    return json.dumps({"type": kind, "timestamp": f"2026-11-01T{ts}.000Z", "message": message, **extra})


def queued(ts, uid, origin, text):
    attachment = {"type": "queued_command", "origin": {"kind": origin}, "prompt": text}
    return json.dumps({"type": "attachment", "timestamp": f"2026-11-01T{ts}.000Z", "uuid": uid, "attachment": attachment})


TEXT = [{"type": "text", "text": "ok"}]
TOOL_RESULT = [{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}]
IMAGE = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": ""}}
# Only p1, p4 and p8 are human prompts. The second is a correction, and the
# third was typed while the agent worked.
PROMPT_LINES = [
    record("user", "00:00:00", "Fix the bug.", uuid="p1"),
    record("user", "00:01:00", [{"type": "text", "text": "[Request interrupted by user]"}], uuid="p2"),
    record("user", "00:03:00", [{"type": "text", "text": "That is wrong, see [Image #1]"}, IMAGE], uuid="p4"),
    record("user", "00:04:00", [IMAGE], uuid="p5"),
    record("user", "00:05:00", TOOL_RESULT, uuid="p6"),
    record("user", "00:06:00", "<task-notification>done</task-notification>", uuid="p7"),
    queued("00:07:00", "p8", "human", "Also fix the test."),
    queued("00:08:00", "p9", "task-notification", "Agent t1 finished."),
]
WORKBENCH_BRIEF = "Workbench worker task: fix.\n\nBrief: /r/b.md. Report: /r/fix.a1.r1.md. Coordinator: t1. Mode: send."


def codex(kind, ts, **payload):
    return json.dumps({"timestamp": f"2026-11-01T{ts}.000Z", "type": kind, "payload": payload})


def codex_usage(ts, rid, out):
    return codex("token_usage_record", ts, response_id=rid, model="gpt-6.3-astra", usage={"output_tokens": out})


def codex_turn(ts, minutes, message):
    return codex("event_msg", ts, type="task_complete", duration_ms=minutes * 60_000, last_agent_message=message)


def codex_prompt(ts, uid, text):
    item = {"type": "UserMessage", "id": uid, "content": [{"type": "text", "text": text}]}
    return codex("event_msg", ts, type="item_completed", item=item)


CODEX_MAIN = [
    codex("session_meta", "00:00:00", id="s1", source="cli"),
    codex("turn_context", "00:00:00", effort="xhigh"),
    codex_prompt("00:00:01", "u1", "Fix the bug."),
    codex_prompt("00:00:02", "u2", "That is wrong."),
    codex_prompt("00:00:03", "u3", '<hc from="t2 fix">Done. Report: /r/fix.a1.r1.md</hc>'),
    codex_prompt("00:00:04", "u6", "Where the plan is wrong, report it. " + "Build the next part. " * 40),
    codex_usage("00:01:00", "r1", 2 * M),
    codex_usage("00:02:00", "r2", M),
    codex_turn("00:05:00", 5, "Done."),
    codex("event_msg", "00:09:00", type="turn_aborted", duration_ms=60_000),
]
CODEX_VERIFIER = [
    codex("session_meta", "00:00:00", source={"subagent": {"thread_spawn": {"agent_role": "verifier"}}}),
    codex_prompt("00:00:01", "u4", "Check the claims."),
    codex_turn("00:02:00", 2, "C2 FAIL\nVERDICT: not ready | C2 fails"),
    codex_turn("00:04:00", 1, "VERDICT: ready | each claim passes"),
]
CODEX_WORKER = [
    codex("session_meta", "00:00:00", id="s2", source="cli"),
    codex_prompt("00:00:01", "u5", WORKBENCH_BRIEF),
    codex_turn("00:03:00", 3, "Done."),
]
CODEX_WORKER_NEXT = [
    codex("session_meta", "00:10:00", id="s2", source="cli"),
    codex_prompt("00:10:01", "u7", "Continue."),
    codex_usage("00:11:00", "r4", M),
    codex_turn("00:12:00", 2, "Done."),
]


def check_codex(stats, folder):
    results = []
    for number, lines in enumerate((CODEX_MAIN, CODEX_VERIFIER, CODEX_WORKER)):
        path = folder / f"{number}.jsonl"
        path.write_text("\n".join(lines) + "\nnot JSON \"task_complete\"\n")
        results.append(stats["scan_codex"](str(path)))
    main_run = results[0]
    assert main_run["prompts"] == {"u1": False, "u2": True, "u6": False}, main_run
    assert main_run["requests"] == {"r1": ("gpt-6.3-astra", "xhigh", 2 * M), "r2": ("gpt-6.3-astra", "xhigh", M)}, main_run
    assert [r["role"] for r in results] == [None, "verifier", "workbench"], results
    if shutil.which("zstd"):
        subprocess.run(["zstd", "-q", str(folder / "0.jsonl")], check=True)
        assert stats["scan_codex"](str(folder / "0.jsonl.zst")) == main_run
        # A damaged file gives no numbers, not a part of them.
        whole = (folder / "0.jsonl.zst").read_bytes()
        (folder / "0.jsonl.zst").write_bytes(whole[: len(whole) // 2])
        assert stats["scan_codex"](str(folder / "0.jsonl.zst")) is None
    assert stats["scan_codex"](str(folder / "gone.jsonl")) is None
    # A bad role can still have a valid nested role. A subagent never counts as the user.
    path = folder / "role.jsonl"
    for source, role in (
        ({"subagent": {"thread_spawn": {"agent_role": "reviewer"}}}, "reviewer"),
        ({"subagent": {"thread_spawn": {"agent_role": [1]}}}, "unknown"),
        ({"subagent": {}}, "unknown"),
    ):
        path.write_text(codex("session_meta", "00:00:00", id="v", source=source, agent_role={"bad": True}) + "\n")
        assert stats["scan_codex"](str(path))["role"] == role, source


TAGGED_BRIEF = f'<hc from="t1">Your task.\n{WORKBENCH_BRIEF}</hc>'
QUOTED_BRIEF = f"Why did this fail?\n{WORKBENCH_BRIEF}"
HANDOFF = "Workbench reviewer task: check.\n\nContext.\n\nBrief: /r/b.md. Workbench depth: 1. Model: default. Effort: high."
REVIEW_BRIEF = WORKBENCH_BRIEF.replace("worker", "reviewer") + " Model: default. Effort: high."
OWNED = WORKBENCH_BRIEF + " Workbench depth: 2. Model: template default. Effort: template default. Owns: /r/a b.md, /r/src."
LAUNCHES = (
    WORKBENCH_BRIEF, HANDOFF, OWNED, TAGGED_BRIEF, REVIEW_BRIEF, HANDOFF.replace("Workbench depth: 1. ", ""),
    OWNED.replace("a b.md", "1. Overview.md"),
    OWNED.replace("a b.md, /r/src", "1. Overview"),
    OWNED.replace("a b.md, /r/src", "2. Project overview"),
    OWNED.replace("a b.md, /r/src", "Dr. Smith.md"),
)
SUFFIXES = (
    "", " Why did this fail?", " Explain.", " Fix it.", " Fix it, please.", " Fix main.py.", " Fix README.md.", " Check /r/src.",
    " Owns: this, please.", f"\n\nWhy did these two run?\n\n{WORKBENCH_BRIEF}",
)


def odd_blocks(ts, *blocks):
    return codex("event_msg", ts, type="item_completed", item={"type": "UserMessage", "id": ts, "content": list(blocks)})


def legacy_prompt(ts, text):
    return codex("event_msg", ts, type="user_message", message=text)


def response_prompt(ts, *texts):
    content = [{"type": "input_text", "text": text} for text in texts]
    return codex("response_item", ts, type="message", role="user", content=content)


def check_claude_prompts(stats, folder):
    path = folder / "claude-prompts.jsonl"
    pasted = '<pasted_content id="1234">' + "wrong\n" * 200 + '</pasted_content id="1234">'
    tagged = "<pasted_content-42>wrong</pasted_content-42>"
    lines = [
        record("user", "00:06:00", pasted + "\nUndo that.", uuid="tail"),
        record("user", "00:06:01", tagged + "\nExplain.", uuid="plain"),
        record("user", "00:06:02", pasted + tagged, uuid="only"),
        record("user", "00:06:03", "<pasted_content>wrong</pasted_content> Do it.", uuid="simple"),
        queued("00:07:00", "q", "human", "That is wrong."),
        record("user", "00:07:01", "That is wrong.", uuid="mirror"),
        record("user", "00:07:02", "That is wrong.", uuid="again"),
        queued("00:08:00", "alone", "human", "Continue."),
        record("assistant", "00:09:00", TEXT, stop="end_turn"),
        record("user", "00:10:00", "Continue.", uuid="later"),
    ]
    path.write_text("\n".join(lines) + "\n")
    prompts = stats["scan"](str(path), True)["prompts"]
    assert prompts == {"tail": True, "plain": False, "simple": False, "q": True, "again": True, "alone": False, "later": False}, prompts

    batch = [
        queued("00:07:00", "one", "human", "Continue."),
        queued("00:07:01", "two", "human", "Stop."),
        record("user", "00:07:02", "Continue.", uuid="first-delivery"),
        record("user", "00:07:03", "Stop.", uuid="second-delivery"),
        record("user", "00:07:04", "Continue.", uuid="repeat"),
    ]
    path.write_text("\n".join(batch) + "\n")
    prompts = stats["scan"](str(path), True)["prompts"]
    assert set(prompts) == {"one", "two", "repeat"}, prompts

    # A second copy can disappear during a profile move or contain a damaged row.
    extra = folder / "other.jsonl"
    extra.write_text("null\n" + record("user", "00:07:05", "Go.", uuid="extra") + "\n")
    result = stats["scan"](path, True, [extra, folder / "gone.jsonl"])
    assert result["detail"]["unread"] == [folder / "gone.jsonl"] and set(result["prompts"]) == {*prompts, "extra"}, result

    # A shorter copy starts at the delivery. Both IDs can also be the same.
    for uid in ("one", "delivered"):
        delivery = record("user", "00:07:02", "Continue.", uuid=uid)
        path.write_text("\n".join([batch[0], delivery, batch[-1]]) + "\n")
        extra.write_text(delivery + "\n")
        for full, part in ((path, extra), (extra, path)):
            prompts = stats["scan"](full, True, [part])["prompts"]
            assert set(prompts) == {"one", "repeat"}, prompts


def check_codex_prompts(stats, folder):
    path = folder / "codex-prompts.jsonl"
    lines = [
        '["user_message"]',
        legacy_prompt("00:06:00", "Undo that."),
        odd_blocks("00:06:01", {"type": "input_text", "text": "Undo that."}),
        codex_prompt("00:06:02", "again", "Undo that."),
        codex_turn("00:07:00", 1, "Done."),
        legacy_prompt("00:08:00", "Undo that."),
        legacy_prompt("00:08:01", "Continue."),
        odd_blocks("00:08:02", {"type": "input_text", "text": "Wrong."}),
        legacy_prompt("00:08:03", "Wrong."),
        response_prompt("00:08:04", "# AGENTS.md instructions for this checkout"),
    ]
    path.write_text("\n".join(lines) + "\n")
    result = stats["scan_codex"](str(path))
    assert len(result["prompts"]) == 5 and sum(result["prompts"].values()) == 4

    def count(parts):
        _, _, facts = stats["codex_work"](parts)
        return sum(kind == "prompt" for _, (kind, _) in facts)

    def part(*lines):
        path.write_text("\n".join(lines) + "\n")
        return stats["scan_codex"](str(path))

    header = codex("session_meta", "00:05:00", id="parent")
    injected = part(
        header,
        response_prompt("00:06:00", "<skill>Injected</skill>", "Undo that."),
        response_prompt("00:06:01", "Explain.", "<codex_internal_context>wrong</codex_internal_context>"),
        odd_blocks("00:06:02", {"type": "text", "text": "<system-reminder>wrong</system-reminder>"},
                   {"type": "text", "text": "Continue."}),
    )
    assert list(injected["prompts"].values()) == [True, False, False], injected
    fork = codex("session_meta", "00:07:00", id="child")
    old = legacy_prompt("00:06:00", "Undo that.")
    new = codex_prompt("00:06:01", "delivered", "Undo that.")
    response = response_prompt("00:05:59", "Undo that.")
    only = part(header, response)
    assert count([only]) == 1
    # No single part contains all three forms, but the pairs overlap.
    for a, b in ((response, old), (old, response)):
        copies = [only, part(header, a, b), part(header, b, new)]
        for order in (copies, copies[::-1]):
            assert count(order) == 1
    upgraded = part(
        header, response, old, new,
        response_prompt("00:07:00", "<environment_context>"),
        response_prompt("00:07:01", "<environment_context>local</environment_context>", "<image>", "</image>", "Photo caption"),
        codex_prompt("00:07:02", "photo", "Photo caption"),
        response_prompt("00:07:03", "Another language model started to solve this problem"),
        response_prompt("00:08:00", "Again."),
        response_prompt("00:09:00", "Again."),
    )
    for parts in ([upgraded], [only, upgraded], [upgraded, only]):
        assert count(parts) == 4
    for pair in ((old, new), (new, old)):
        combined = part(header, *pair)
        for parts in (
            [combined, part(header, new)],
            [part(header, old), part(header, new), combined],
            [part(header, old), part(fork, header, *pair)],
            [part(fork, header, old), combined],
        ):
            assert count(list(parts)) == 1

    same_time = part(header, old, legacy_prompt("00:06:00", "Continue."))
    assert len(same_time["prompts"]) == 2, same_time
    for reply in (
        codex("event_msg", "00:06:00", type="agent_message", message="Done."),
        codex("event_msg", "00:06:00", type="item_completed", item={"type": "AgentMessage"}),
        codex("response_item", "00:06:00", type="message", role="assistant", content=[]),
    ):
        repeat = part(header, old, reply, new)
        assert len(repeat["prompts"]) == 2, repeat


def check_edges(stats, folder):
    """Check worker and reviewer launch prompts in both tools."""
    path = folder / "edge.jsonl"
    def claude(*lines):
        path.write_text("\n".join(lines) + "\n")
        return stats["scan"](str(path), True)

    quote = claude(record("user", "00:06:00", "Look.", uuid="a"), record("user", "00:07:00", WORKBENCH_BRIEF, uuid="b"))
    assert not quote["workbench"] and len(quote["prompts"]) == 2, quote
    quote = claude(record("user", "00:06:00", QUOTED_BRIEF, uuid="a"), record("user", "00:07:00", "Please explain.", uuid="b"))
    assert not quote["workbench"] and len(quote["prompts"]) == 2, quote

    for launch in LAUNCHES:
        for suffix in SUFFIXES:
            prompt = launch + suffix
            claude_run = claude(record("user", "00:06:00", prompt))
            path.write_text(codex_prompt("00:06:00", "a", prompt) + "\n")
            codex_run = stats["scan_codex"](str(path))
            workers = claude_run["workbench"], codex_run["role"] == "workbench"
            assert workers == (not suffix, not suffix), (prompt, workers)
            if suffix:
                counts = len(claude_run["prompts"]), len(codex_run["prompts"])
                assert counts == (1, 1), (prompt, counts)

    # The first message of a session decides its role, also over two files.
    quote_next = [codex("session_meta", "00:10:00", id="s1", source="cli"), codex_prompt("00:11:00", "q", WORKBENCH_BRIEF)]
    for lines, sessions, workers in (((CODEX_WORKER, CODEX_WORKER_NEXT), 0, 1), ((CODEX_MAIN, quote_next), 1, 0)):
        results = []
        for part in lines:
            path.write_text("\n".join(part) + "\n")
            results.append(stats["scan_codex"](str(path)))
        roles, _, _ = stats["codex_work"](results)
        assert list(roles.values()).count("workbench") == workers
        assert list(roles.values()).count(stats["MAIN"]) == sessions


def main():
    stats = runpy.run_path(str(SCRIPT))
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp).resolve()
        check_claude_prompts(stats, folder)
        check_codex_prompts(stats, folder)
        check_codex(stats, folder)
        check_edges(stats, folder)
        path = folder / "t.jsonl"
        path.write_text("\n".join(PROMPT_LINES) + "\n")
        prompts = stats["scan"](path, True)["prompts"]
        assert prompts == {"p1": False, "p4": True, "p8": False}, prompts
    print("agent-stats: all checks passed")


if __name__ == "__main__":
    main()

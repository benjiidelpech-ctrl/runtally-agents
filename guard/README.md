# RunTally Guard

**Stops Claude Code from launching the same subagent task twice.**

The free checker tells you afterwards that an agent ran twice. Guard steps in before the second launch.

Claude Code now starts most subagents in the background. The parent first gets a receipt with an agent ID. The result only arrives later, in a task notification. In that gap, Claude or you can launch the same task again. Two agents then edit the same files, open two pull requests, or spend the tokens twice.

Guard is a `PreToolUse` hook. Before each `Agent` call, it reads the local transcript and looks for an earlier launch of the same task:

| The earlier launch… | Guard | What Claude is told |
| --- | --- | --- |
| finished | pauses the repeat | when it finished, its tool uses and tokens, and where its result is |
| is still running | pauses the repeat | its last activity, its output file, and to wait for the notification |
| got an ID, but its log is idle or missing | pauses the repeat | to check the output file or child log first |
| failed to launch or failed | lets it through | nothing: a retry is fair |
| is in the same message (parallel calls) | pauses the second copy | that one copy is already starting |

Guard steps in **once** per repeated task. If Claude or you call `Agent` again with the same prompt, it goes through. You always keep the last word.

```
RunTally Guard paused a repeat of “api tests”, ~41k tokens kept.
```

## Install

Requires Node.js 20+ and Claude Code with hooks (tested on Claude Code 2.1).

```sh
curl -fsSLO https://raw.githubusercontent.com/benjiidelpech-ctrl/runtally-agents/main/guard/guard.cjs
node guard.cjs install
```

`install` copies the script to `~/.runtally/guard.cjs`, backs up `~/.claude/settings.json`, and adds two hooks. Your other settings and hooks stay as they are. New Claude Code sessions pick it up.

```sh
node ~/.runtally/guard.cjs report      # what Guard caught: last 7 days and all time
node ~/.runtally/guard.cjs status
node ~/.runtally/guard.cjs uninstall   # removes only Guard's hooks
```

By default, Claude receives the pause as a refused tool call with the reason. This works in unattended runs. To be asked yourself instead, write `{"onRepeat":"ask"}` to `~/.runtally/config.json`.

## Free and Pro

| | Free | Pro |
| --- | --- | --- |
| Detects every repeated launch | ✓ | ✓ |
| Pauses repeats | the first 3 | every one |
| Weekly summary at session start, `report` | ✓ | ✓ |

After the three free pauses, Guard keeps reporting each repeat and what it cost, without pausing it. [Agents Pro](https://runtally-agents.bdelpech.chatgpt.site/subagents?src=guard#pro) includes Guard. Activate your key with `node ~/.runtally/guard.cjs activate RTG1…`. The key is checked offline.

## Privacy and limits

- Guard reads the transcript and child logs on your machine. It makes no network request.
- `~/.runtally/ledger.jsonl` keeps the time, the outcome and a token count. No prompts, paths or IDs.
- Tokens are counted only for a task that already finished: the tokens of its earlier run. For a copy that is still running, the final cost is not known yet, so nothing is counted.
- Two launches count as the same task when their prompts match after spacing and case, or share at least 85% of their words (long prompts only).
- Guard cannot see whether a task succeeded, or stop an agent that is already running.
- Claude Code only for now. Codex is not supported.
- If anything goes wrong, Guard prints nothing and lets the call through. It never breaks a session.

# RunTally Agents

**Did a Codex or Claude Code subagent actually use a tool?**

A parent log can contain a successful `spawn_agent` response while the child's log is missing. Before sending the same task twice, check which evidence you have.

**[Try the free checker](https://runtally-agents.bdelpech.chatgpt.site/subagents?src=github)** · [Download the synthetic examples](https://github.com/benjiidelpech-ctrl/runtally-agents/archive/refs/heads/main.zip) · [See the eight-session report](https://runtally-agents.bdelpech.chatgpt.site/report?src=github)

## Stop the same agent from running twice

[RunTally Guard](guard/README.md) is a Claude Code hook. Before each subagent launch, it checks the transcript for the same task. If that task already finished, is still running, or got an ID with no activity, Guard pauses the repeat once and tells Claude where the first run is. The first three pauses are free. Everything runs locally.

```sh
curl -fsSLO https://raw.githubusercontent.com/benjiidelpech-ctrl/runtally-agents/main/guard/guard.cjs
node guard.cjs install
```

## One tool replied. Did the next one?

[Find missing tool results locally](https://runtally-agents.bdelpech.chatgpt.site/missing-tool-results?src=github) in Claude Code and Codex JSONL files. Check the [three-line example](examples/missing-return.jsonl). Read has a result on line 2. Bash has no matching return after line 3. Check the running process and the output before retrying.

[Ten synthetic cases](examples/README.md) · [Offline checker source](missing.cjs) · [Use without counters](https://runtally-agents.bdelpech.chatgpt.site/missing-tool-results?private=1)

With Node.js 20+ in the unzipped repository, run `node missing.cjs --demo`. No dependency install. This free check is separate from the Pro delegation report.

A last line cut off mid-write, as in a log that is still being written, is reported as `truncated: true` and leaves the other results unchanged. `node test/check.cjs` checks the checker against every example below.

## Check a delegation before you retry it

Choose a symptom to inspect a small working example. You can also open a parent JSONL and its matching child files locally.

| Symptom | Check |
| --- | --- |
| Claude Code lost an overnight update | [Review launch errors and gaps](https://runtally-agents.bdelpech.chatgpt.site/claude-code-overnight?src=github) |
| Codex shows several launch cards | [Count failed attempts separately](https://runtally-agents.bdelpech.chatgpt.site/codex-duplicate-spawns?src=github) |
| Claude Code reports completion without output | [Inspect the child's tool return](https://runtally-agents.bdelpech.chatgpt.site/claude-code-completed-no-output?src=github) |
| Codex stays at `pending_init` | [Compare a launch ID with the child log](https://runtally-agents.bdelpech.chatgpt.site/codex-pending-init?src=github) |
| Claude Code cannot find a transcript | [Match an older session to its child](https://runtally-agents.bdelpech.chatgpt.site/claude-code-no-transcript?src=github) |

A tool error still shows activity. Check the original output before deciding if work succeeded. One session is free. Agents Pro scans a folder and saves a local HTML report for US$9 once.

## Reproduce the missing-child case

These are small, fictional JSONL traces. You can inspect them directly on GitHub without running code or uploading logs.

1. Unzip the examples. Open the [checker](https://runtally-agents.bdelpech.chatgpt.site/subagents?src=github) and select **Check local logs**.
2. Choose only [parent.jsonl](codex/parent.jsonl). Lines 4 and 6 are both unconfirmed.
3. Choose **Check local logs** again. Select the parent and [child.jsonl](codex/child.jsonl) together. Only the result on line 6 changes.

| Parent call | Evidence with both files | Decision |
| --- | --- | --- |
| [Line 2](codex/parent.jsonl#L2-L3) | Launch error. The requested path already exists. | Check the existing task before retrying. |
| [Line 4](codex/parent.jsonl#L4-L5) | Unconfirmed. The child ID has no matching log. | Find the child trace before deciding. |
| [Line 6](codex/parent.jsonl#L6-L7) | Activity observed. The [child tool returned exit code 1](codex/child.jsonl#L2-L3). | Inspect the failed assertion. The task may still be unfinished. |

A tool result establishes activity, including when a tool fails. The checker cannot establish that an agent is still running or that the task succeeded. A missing log alone is insufficient reason to retry.

## Codex queued my message. Did the task start?

A queue receipt can appear after a failed resume. If Codex says the thread already has an active writer, check the original thread for a later reply or tool result before retrying. A queue receipt alone cannot establish that the agent started work.

[Open the two-line example](https://runtally-agents.bdelpech.chatgpt.site/stop-check?src=github-example) · [Read the CLI guide and JSON format](https://runtally-agents.bdelpech.chatgpt.site/stop-check.md)

Stop Check is a free, read-only preview. With Node.js 20 or newer, inspect the [source](https://runtally-agents.bdelpech.chatgpt.site/stop-source.txt), save the [CLI](https://runtally-agents.bdelpech.chatgpt.site/stop-check.cjs) and compare its hash with the [published digest](https://runtally-agents.bdelpech.chatgpt.site/stop-sha256.txt) before running it.

```sh
node stop-check.cjs --self-test
node stop-check.cjs --demo resume --json
```

The example returns `sameThreadResumeFailure: true` for two adjacent lines with the same thread ID. A missing match is inconclusive. The checker cannot see running processes or restart them. It also distinguishes a generic Claude Code HTTP 429 from an explicit weekly limit in supported error records.

## Check a folder of Claude Code sessions

The [Claude Code folder](claude) includes eight parent logs and six child logs. For a single check in the browser, select [checkout.jsonl](claude/checkout.jsonl) together with its [child](claude/checkout/subagents/agent-3.jsonl). The failed tool still counts as activity.

| Result | Parent files |
| --- | --- |
| 1 launch error | build |
| 2 unconfirmed | auth (child missing), search (tool return missing) |
| 5 with activity | api-review, checkout, lint, migration, unit-tests |

**One session is free.** [Install the free VS Code extension](https://runtally-agents.bdelpech.chatgpt.site/subagents?src=github#install) on desktop VS Code 1.90+ and run **RunTally Agents: Check one session** on a parent file. The extension also checks its matching Claude subagents folder.

**[Preview the Pro report](https://runtally-agents.bdelpech.chatgpt.site/report?src=github)** if you review multiple sessions. On these fixtures the eight free checks and one Pro folder scan agree. [Agents Pro](https://runtally-agents.bdelpech.chatgpt.site/subagents?src=github#pro) scans a folder and saves a local HTML report. US$9 once, one user. Includes a desktop VSIX and optional Node.js 22+ CLI.

## Privacy and scope

This repository contains synthetic examples. The checker runs on your device. Keep real logs, session IDs, prompts, filenames and private repositories out of public issues. Partial writes, unsupported events and ambiguous identifiers can leave the result unconfirmed.

For GitHub Actions retries, use the separate [RunTally CI audit](https://github.com/benjiidelpech-ctrl/runtally-ci).

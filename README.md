# RunTally Agents

**Did a Codex or Claude Code subagent actually use a tool?**

A parent log can contain a successful `spawn_agent` response while the child's log is missing. Before sending the same task twice, check which evidence you have.

**[Try the free checker](https://runtally-agents.bdelpech.chatgpt.site/subagents?src=github)** · [Download the synthetic examples](https://github.com/benjiidelpech-ctrl/runtally-agents/archive/refs/heads/main.zip) · [See the eight-session report](https://runtally-agents.bdelpech.chatgpt.site/report?src=github)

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

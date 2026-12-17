# Ten checks for tool calls and returns

Choose any example in the [local checker](https://runtally-agents.bdelpech.chatgpt.site/missing-tool-results?src=github) or run `node missing.cjs examples/missing-return.jsonl` from the repository root with Node.js 20+. All files are synthetic. No external accounts or keys are required.

Read the CLI `reason` fields in input order. The web view groups uncertain rows together. Each file is checked separately. Neither missing nor paired results establish live process state.

| Synthetic trace | Expected reasons | What to check |
| --- | --- | --- |
| [missing-return](missing-return.jsonl) | paired, missing | A first return proves activity. Check the subsequent call on line 3 before retrying. |
| [interleaved](interleaved.jsonl) | paired, paired | Match by ID even when two results arrive in reverse order. Check the replay separately. |
| [failed-with-reply](failed-with-reply.jsonl) | paired | A failed command still produced a return. Inspect the error. |
| [duplicate-id](duplicate-id.jsonl) | duplicate | A repeated ID prevents a reliable match. Check for merged traces. |
| [return-only](return-only.jsonl) | orphan | A clipped file may start with a return. Find the preceding segment. |
| [reversed](reversed.jsonl) | order | A result before its call needs an ordering check. |
| [missing-id](missing-id.jsonl) | partial | An unkeyed output cannot safely be assigned to the nearest call. |
| [parallel-gap](parallel-gap.jsonl) | missing, paired | The second return does not close the first call. Look for an output with the original ID. |
| [two-kinds](two-kinds.jsonl) | missing, orphan | An output for a different tool family cannot close a function call. |
| [two-sessions](two-sessions.jsonl) | mixed | Separate sessions before interpreting matching IDs. |

[Full matching rules and limits](https://runtally-agents.bdelpech.chatgpt.site/missing-tool-results.md)

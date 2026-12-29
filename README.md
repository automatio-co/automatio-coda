# Automatio connector for Superhuman Docs and Superhuman Go

(Superhuman Docs was called Coda, and a connector was called a pack.)

Research with sources, page texts, screenshots and longer jobs for an AI agent, inside a doc or a Go chat.

| Building block | What it does | Credits |
|---|---|---|
| `Sources(question, [count])` | Searches the web and returns the text of the best pages with their addresses | 1 + 1 per page |
| `WebResults(query, [country], [language])` | A list of pages with title, address and preview | 1 |
| `Page(url)` and the column type "Page Text" | Title and main text of a public page | 1 |
| `Screenshot(url, [device], [fullPage])` | A picture of a public page. The link works for 30 days | 2 |
| `PageSnapshots` table | Text and picture of up to 25 pages, refreshed on the table's schedule and kept in the doc | 3 per page and refresh |
| `StartTask(goal, [taskKey], [continueFrom])` button | Gives the agent a job and returns a Task ID at once | what the job needs |
| `Task(taskId)`, `CheckTask(taskId)` | Status and result of a task | free |

## Tasks in a doc

1. In a table, add a button column with the action `StartTask`. Use `thisRow.RowId()` as `taskKey`, so a second press never starts a second paid task. To run a row again on purpose, change the key.
2. Store the button's result in a column, for example `Job`.
3. Add a column with `Task(thisRow.Job.TaskId)`, or a button with `CheckTask`, to see the status and the result.

A connector run ends after one minute and cannot wait, so a start and a check are always two steps.

## The key

People connect their own Automatio account with an API key from https://automatio.ai/integrations?tab=api-keys ("Agent runs" for tasks, "Data tools" for the rest). The platform stores it and adds it to each request. This code never sees it. Requests go to `automatio.ai` only.

## One file

`studio/plugin.ts` is the whole connector in one file, for the editor of Plugin Studio (`npm run studio` makes it again).

## Work on it

```sh
npm install
npm run typecheck
npm test          # against a fake API on localhost
npm run validate
npm run build
```

MIT licence. Help: support@automatio.ai

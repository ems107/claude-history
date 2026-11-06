# Subagents, offloaded output, questions and plans

**Load this when:** you touch subagent parsing or the ⑂ panel, `AskUserQuestion` answers, plan mode, or the `tool-results/` files — `parser.ts`, `lib/subagents.ts`, `AnsweredQuestion.tsx`, `PlanCard`, `PlanPanel`, `PlanReview`, `lib/plans.ts`, `lib/planAnchors.ts`, `routes/subagents.ts`, `routes/plans.ts`, `routes/planReviews.ts`, and the composer half in [AI_RUNNING_CLAUDE.md](AI_RUNNING_CLAUDE.md).

Line-level format is in [AI_TRANSCRIPTS.md](AI_TRANSCRIPTS.md) (task notifications especially); their cost in [AI_COST_AND_CONTEXT.md](AI_COST_AND_CONTEXT.md); how the panel draws all this in [AI_VIEWER.md](AI_VIEWER.md).

## Invariants

- **A subagent is three things in three places** — the call, the report, its own transcript — joined by `toolUseId` and `taskId`, **never by the description**.
- **The report exists only in the parent's `<task-notification>`** — or, when the agent handed it back, in the hand-back just before it; the call's own tool result is boilerplate either way.
- **Never assume a notification id belongs to an agent** — background commands notify through the same channel.
- **A nested agent's call and report live in its PARENT agent's transcript**, and only the search for the call says who that parent is.
- **Read an `AskUserQuestion` answer from `toolUseResult`, never from the prose** — and never `split(',')` it.
- **`annotations` is the only copy of a note** written beside a pick.
- **Picks AND free text in one answer is a multiSelect shape** — a single-choice question has one answer slot.
- **Read an option's drawing from the tool INPUT** (the echoed `questions` are stripped), render it in a `<pre>`, never through markdown.
- **An agent's transcript is refreshed by the `agents` list of `sessions-changed`** — its own query key, which nothing else on the page reaches.
- **An agent OUTLIVES the turn that launched it**, so `running` may never be read off the session being busy: it is a report that has not come back, a CLI still alive, and a recent write.
- **A plan's verdict is the TYPE of `toolUseResult`**, not its wording.
- **A terminal does not write the `ExitPlanMode` line until the dialog is ANSWERED** — so while the plan is on screen it exists only as `~/.claude/plans/<slug>.md`. Remarks are keyed on the plan's TEXT for that reason, never on the call's id.
- **The `plans/<slug>.md` file is a working copy that gets overwritten** — the transcript is the archive.

## Subagents

Sibling directory: `<sessionUuid>/subagents/agent-<17hex>.jsonl` + `agent-<17hex>.meta.json` (`agentType`, `description`, `toolUseId`, `spawnDepth`). The `toolUseId` matches the parent's agent `tool_use` block — the tool is called **`Agent`** in current CC, not `Task`, and nothing keys on that name precisely because it moved.

**Three artifacts, three places, and they have to point at each other:**

| Artifact | Where | Join |
| --- | --- | --- |
| The call that sent it out | parent transcript, `tool_use` | `toolUseId` |
| The report it filed back | parent transcript, `<task-notification>` `<result>` | `taskId` (= `<task-id>` = the agent id) |
| Its own transcript | `subagents/agent-<id>.jsonl` | the id in the filename |

`buildSubagentIndex` joins them on those ids and **never on the description** — it is three words and repeats across retries.

A **fork subagent** (`subagent_type: "fork"`, `agentType: "fork"` in its `meta.json`) inherits the conversation rather than a brief, and its transcript says so without copying it: the first line is `type: "fork-context-ref"` (`parentSessionId`, `parentLastUuid`, `contextLength`), and its own lines start at `parentUuid: null`. The drawer draws only what the fork did — checked on `15a86025`, agent `a0f4b7f2…`. On by default in the SDK, and so in the composer, since CLI 2.1.302.

- **The report is only in the notification.** The call's own tool result is 1,084 characters of identical harness boilerplate; see [AI_TRANSCRIPTS.md](AI_TRANSCRIPTS.md#task-notifications) for the block's fields and for the queued envelope that carries most of them.
- **…unless the agent handed it back.** In auto mode (CLI 2.1.271+) a subagent ends with a `SubagentHandback` call whose `input.message` IS the report, and the notification that follows says only *"This agent's report was delivered to you as a message from "<agentId>" (its SubagentHandback call). Read it there; it is not repeated here."* Read as a report, that sentence was all the panel and the conversation had for all 14 agents here that handed back, across 7 sessions.
  - **The message arrives in either envelope a notification uses**: a `queued_command` attachment while a turn runs (6 here, `commandMode: "prompt"`), or an `isMeta` `user` line opening *"Another Claude session sent a message:"* that wakes an idle session (8). Both carry the same `origin`: `kind: "peer"`, **`handback: true`** — what tells it from any other message between sessions — `from` and `senderTaskId` (the agent id, which is the `<task-id>` of the notification after it), `body`, and on the newer ones `name` and `handbackReportText`.
  - **The report is `handbackReportText` where it exists** (10 of 14), and otherwise `body` after its `The report follows:` line with every line's two-space indent taken off — both equal the call's `input.message` byte for byte, 14 of 14. The `prompt` wraps the same body in `<agent-message from="…">`.
  - **One report per agent.** `eb137b52`'s `a3cd4b89` called `SubagentHandback` twice, and the second was refused (*"Nothing was sent: your report was already delivered"*); its two notifications both point at the one hand-back.
  - **The hand-back is drawn where it landed, as a notice of that agent's carrying the report** (`handbackOf`), and the pointer is dropped from the notification once the report it names has been drawn (`handbackPointer`) — in the `user` envelope Claude answers the report before the notification arrives (12 lines later in `eb137b52`), so the report cannot move down to it. The row therefore has two notices, and leads with the last that carries a report (`reportedOf`): its `→ back` time, its `↓ the report`, the report a nested row shows. The status still comes from the notification.
- **Not every notification is an agent's.** A background command notifies through the same channel with a 9-character id matching no transcript (11 of the 16 notices in `980751cb`), so look the id up in the session's subagents instead of trusting its shape.
- **A row whose call is not in this parse must say so** rather than offer a dead button — a fork copies no calls (see forks in [AI_TRANSCRIPTS.md](AI_TRANSCRIPTS.md#forks-forkedfrom)).
- **An agent's report may be missing legitimately.** 31 agents here find their call 31 times; only 25 have a report. "No report" with a disabled button and the reason on it is the truthful row, never a guess.

### Nested agents

**An agent can spawn agents** (`spawnDepth` 2 and up: 4 of the 31 here). Their transcripts sit in the SESSION's `subagents/` directory like any other — so they are listed and their cost counts — but **the call that created them and the report they filed are in their PARENT agent's transcript**, not in the conversation.

**Nothing in `meta.json` says who the parent is.** The only way to know is to look for the call: whichever fetched transcript holds a `tool_use` with that `toolUseId` is the agent that made it. Everything else about such a row — its times, its brief (`input.prompt` of the call there) and its report — is read from that parent's transcript too, so it can look like any other row.

Those reports only exist because a notification inside a subagent transcript is written `isMeta: true`; if they come back empty, that rule regressed ([AI_TRANSCRIPTS.md](AI_TRANSCRIPTS.md#task-notifications)).

### Workflow agents

**The Workflow tool's agents live one level down, and nothing read them until one ran**: `subagents/workflows/<runId>/agent-<id>.jsonl` + `.meta.json`, beside a `journal.jsonl`, with the run's own record at `<sessionUuid>/workflows/<runId>.json` and its script under `workflows/scripts/`. The run id reads `wf_…`. Until then every reader listed `subagents/` flat, so a workflow's agents were in no total, no ⑂ panel and no deep scan. `subagentDirs` (`scanner.ts`) is now the one list of folders, and the scanner, the enricher, the parser, the deep scan and the agent route all walk it. Fixture: `cd2180fb`, run `wf_07005c21-692` — two haiku agents, $0.010 between them, exactly what the session's agent total grew by.

The transcripts are ordinary agent ones (`isSidechain`, their own `api-request` lines, 5-minute cache writes, `attributionAgent: "workflow-subagent"`). Two things differ, and both break a join the panel relied on:

- **The meta names no call** (`agentType: "workflow-subagent"`, `description` = the agent's label in the script, `workflowPhase`, `model`; no `toolUseId`), and one Workflow call runs every agent of its run. So the call is found from the parse — the Workflow tool result quotes the run id (`Run ID: wf_…`, `linkWorkflowCalls`) — and it is kept out of `agentIdByToolUse`, which gives a call ONE agent to open.
- **The report never reaches the conversation.** Each agent's return value goes to the run's `journal.jsonl` (`{"type":"result","agentId":…,"result":…}`) and the conversation gets one notification for the whole run, under the run's task id. So `workflowCompleted` is read from the journal, and a row with no result there is `unknown` rather than `running`: its silence in the conversation says nothing.

**The agent id is written on screen** — on the row and in the drawer header — and indexed like a session's ([AI_SEARCH.md](AI_SEARCH.md)). It is what the URL carries and what a notification calls the agent; while it appeared nowhere on the page there was no way back from the string to the thing.

### A running agent

All of the above is written as archaeology, and an agent that is working right now is the same three artifacts arriving one line at a time. The panel and the drawer are windows on that, not photographs of it.

**The watcher already sees those writes; the event is what had to learn to name them.** `subagents/*.jsonl` sits under `projects/`, which is watched recursively, and `ScannedSession.subagentBytes` is compared on every rescan — that is how a session's spend stops being stale ([AI_ARCHITECTURE.md](AI_ARCHITECTURE.md)). But "some agent under this session wrote" cannot be acted on: with the list open, every agent of the session is a mounted query of 350-500 KB. So the scan keeps the bytes **per agent** (`subagentSizes`), `rescan` diffs that map, and `sessions-changed` carries `agents: {sessionId, agentId}[]` — measured over one live agent: 42 events, 15 naming none, 27 naming exactly the one that was writing and never another.

**What `running` means, and the one thing it must not be read off.** An agent has no status anywhere: it shares its parent's process, so nothing writes `busy` for it — and **`busy` on the parent is the wrong question**, which is the bug this rule was rewritten to fix. An agent is launched asynchronously and the turn that launched it ENDS while it works; that is the whole reason the report has to WAKE the session. Gated on the parent being mid-turn, the indicator vanished from the drawer of an agent that was visibly still writing.

So `subagentStatus` takes three facts, and gives up rather than guess at either edge:

- **No report, and the absence has to be evidence.** The only thing that says an agent finished is the report it hands back. Its absence means "not yet" solely where we hold the transcript it would land in: a nested agent reports inside the agent that spawned it and a `/branch` fork copies no calls at all, so there the answer stays `unknown`. The panel does better for a nested row, because the tree it draws was built by reading that parent, and it feeds `nesting.reportStatus` into the same rule. The drawer opened on a nested agent draws no indicator — the honest answer rather than a smaller lie.
- **The CLI it lives in is still alive** — `['live']`, which verifies the pid. Alive, not busy. Nothing survives the process, so a session that has exited has no agent working, which is also what makes the corpus's report-less agents (`9ef9f798`: 3 agents, 0 reports) read as the gap they are.
- **It has written something recently**, `AGENT_SILENCE_MS` — and the number is there to stop claiming, not to catch a working agent out. Measured over the 75 agent transcripts on this machine: 5,748 gaps between consecutive lines, p50 0.6 s, p90 5 s, p99 52.5 s, longest **358 s** (one slow tool call). The grace is 15 minutes, 2.5x that. What it bounds is an agent whose report never arrives at all — killed mid-run, or a notification a compaction swallowed — which would otherwise wear the indicator for as long as its session stayed open. It needs a clock that ticks, because nothing else will take that row away: `SessionViewPage` re-reads it every 15 s, and only while something is outstanding.
- **This must not be hung off the enrichment.** The enricher streams every one of these files already and could collect the `<task-id>`s, closing the nested case — but enrichment lands *late by design*: a grown session is re-parsed in the background, ~105 ms per message, and its summary keeps the PREVIOUS figures meanwhile ([AI_ARCHITECTURE.md](AI_ARCHITECTURE.md)). That is what stops the counts flickering, and it is exactly why an indicator cannot be hung off them — it would be a message behind for as long as the parse takes, saying an agent is idle while it writes. An indicator that lags lies as surely as one that flickers. The clock it does use is `SubagentMeta.lastWriteMs`, the transcript's mtime, served with the metas and refreshed by the same event.
- **There is a hole at the end and it is the format's.** The report is written into the parent when the parent receives it, so between an agent finishing and its notification landing the drawer still says `working`. That is the same hole the harness has; there is nothing fresher to read.

**And the conversation says so too.** A turn that ends with agents outstanding used to leave a finished-looking answer as the last thing on screen, so the foot of the conversation carries `⑂ N subagents still working…` while `Claude is working…` is false — the one wait whose sentence the working row actually draws, since the count cannot be read off a spinner, with one clock, counting from when the first of them was sent out ([AI_VIEWER.md](AI_VIEWER.md#the-same-row-inside-a-subagents-drawer)). Background tasks join the same sentence, and while a turn is in flight both are counted after its clocks ([AI_VIEWER.md](AI_VIEWER.md#what-the-turn-sent-out-counted-after-the-clocks)).

**The drawer follows the end while it is working**, with the conversation's own pill and hook — an agent's transcript is opened to watch it work — and the row it draws is the conversation's own indicator with the agent's clocks in it ([AI_VIEWER.md](AI_VIEWER.md#the-same-row-inside-a-subagents-drawer)).

## Offloaded tool outputs

`<sessionUuid>/tool-results/*.txt`. The carrying user line has the structured field `toolUseResult.persistedOutputPath` (absolute) — **use it as the primary source**. The in-text form is `<persisted-output>\nOutput too large (NN KB). Full output saved to: <abs path>` (match "output saved to:" case-insensitively).

A quoted reference (inside a subagent report, say) can point into a DIFFERENT session's directory, so keep paths projects-relative and **validate on serve**: the endpoint must verify the resolved path stays inside that session's `tool-results/`.

## `AskUserQuestion`

**The answer is written twice and only one form is unambiguous.** The carrying user line has the structured `toolUseResult.answers` (question text → what was chosen) beside `questions` and `annotations`; the result TEXT repeats it as `"question"="answer"` pairs, and reading THOSE back is guesswork — 7 of the 64 questions here carry a quote, and one (`…marcar repos como "solo lectura"…`) had its answer read off the wrong pair and lost entirely, while an answer containing a quote was truncated at it.

So: **structured field first, prose only as a fallback**, anchored on the question texts we already hold (a value ends at the first quote followed by the joiner, by ` selected preview:`, by ` notes:` or by the tool's closing sentence).

- A **decline** writes no answers at all (`"The user declined."`, with the prose spread into a character-keyed `toolUseResult`).
- A question answered with **notes alone** writes `=(no option selected)` in the prose, which cannot express it, and `"(notes only)"` in the structured field.

### Splitting an answer

**The answer to a multiSelect is ONE string joined with `", "`, and labels contain commas** ("Stash, tags y worktrees", "Detectar y guiar, resolver fuera"). `split(',')` is wrong in both directions: options really picked drew as unpicked because only half a label was looked for, and a single-choice answer whose label held a comma matched nothing and was then announced as **"typed instead"** — the viewer inventing a free-text answer nobody typed. 12 of the 64 questions here rendered wrongly.

Consume the answer **from the front, longest label first** (a label can be a prefix of another); what is left over never matched an option and IS the "Other" text — which must be shown BESIDE the picks, not only when nothing matched: 2 answers here are boxes ticked *plus* a typed requirement, and both were dropped from the page.

**`(notes only)` is a sentinel, not an answer.** `splitAnswer` matched no label against it and the card drew `✎ (notes only) — typed instead`, with the real sentence nowhere. Test the string and treat it as answered-with-no-pick.

**One answer slot, unless the question says otherwise.** Picks-plus-typed-text is a real answer *on a multiSelect* — 2 of them here — and nonsense on a single-choice question, where both go into the one slot and are joined by the same `", "`: `cd50fa54` recorded `"Notificaciones dentro de la propia UI (toast/banner), kk"` against a `multiSelect: false` question. Nothing can read that back as one answer, and nothing should: Claude gets a label with a word glued to it, and `splitAnswer` — correctly — reports an option taken AND something typed, so the card drew two picks on a question that had one. The rule belongs to whatever WRITES the answer, and in this app that is `QuestionPanel` ([AI_RUNNING_CLAUDE.md](AI_RUNNING_CLAUDE.md#why-the-sdk-and-what-it-must-produce)); the reader stays literal, because a transcript written elsewhere may hold anything.

**"Other" and a note are two different affordances**, and the corpus keeps them apart: free text goes into `answers` (7 of them, 2 alongside picks), a note goes into `annotations`, and only the note can leave the answer empty. Anything writing this format — the composer does — has to reproduce both, plus the sentinel.

`response` (freeform text replying to the card rather than to a question) and `afkTimeoutMs` (the dialog resolved itself while the user was away) are in the tool's output schema too; neither has been written on this machine yet.

### Notes (`annotations`)

**`toolUseResult.annotations[question]` is `{preview?, notes?}`** — optional, sometimes `{}`, present only where there is something to say (24 of the 33 structured results, 23 previews, 4 notes). `preview` is the drawing of the option taken, normally identical to the input's.

**`notes` is free text written BESIDE a pick and this is its only copy**: the answer string does not carry it, and in the prose it runs into the tool's closing sentence with `. ` between them. All four here state a real requirement ("Esta opción, pero explicando el motivo (si se conoce)", "Pero con sangría, que se note que no es un prompt normal") — read the pick without the note and you get the opposite instruction to the one given, so a note is drawn and never folded away.

### Drawings (`options[].preview`)

**An option can carry a DRAWING, and it is not markdown.** A mockup Claude writes to make a choice comparable — 68 of the 215 options here, across 24 of the 78 questions, 60-853 characters, p50 368, up to **19 lines by 114 columns**. It is ASCII/box-drawing art: two of them contain ``` *inside the box*, so a markdown pass eats them. Render in a monospace `<pre>` with `whitespace-pre` and a scroller of its own — wrapping one destroys it and 114 columns will otherwise push the page sideways. **Never on a `multiSelect` question** (0 of 7), which is what the tool's own schema says.

**Read it from the tool INPUT**: CC 2.1.221 strips `preview` (and `multiSelect`) from the `questions` it echoes into the result, so `edacebe6` has 3 in the input and 0 in the echo.

**A drawing is TERMINAL art, and a browser will not put it on the grid by itself.** Every character is meant to be one cell — **two for an emoji**, verified on the two framed drawings here that carry one (counting `👤` as 2 makes them rectangular, as 1 does not). But the monospace stack has no glyph for **22 of the 167 characters** these drawings use, so Chrome falls back to a proportional symbol font and draws them 0.9-2.5 cells wide: `👤` 2.497, `⟶` 2.145, `✎` 1.819, `⚙` 1.533, `✔` 1.457, `↺` 1.422. One of those anywhere in a line shifts everything after it, and it was breaking **17 of the 23 drawings Claude had drawn correctly**. No font fixes it — on this machine Cascadia Mono covers 6 of the 22, and Consolas, Lucida Console, Courier New and the generic `monospace` cover none. So `monoCells.ts` MEASURES each character against `1ch` and gives the ones that come out wrong an explicit `width` in `ch` — measured rather than listed, because a list is a list of the symbols yesterday's drawings happened to use. Only 11 characters on a whole page needed it.

**What that does NOT fix, and must never be made to: 19 of the 42 framed drawings are crooked in the transcript itself.** Claude miscounted by a character or two — including in this repo's own sessions. They are shown exactly as written, and a rendered spread of exactly one cell is the correct rendering of a one-character miscount, not a bug to chase.

## Plan mode

**It leaves five different marks and only two can be trusted on their own.** `ExitPlanMode` is the plan being submitted for approval; the verdict comes back on the result line, and **the three shapes it takes are three different TYPES**, which is what decides the reading:

| Case | `toolUseResult` |
| --- | --- |
| **Approved** (10 of the 14 archived calls) | an OBJECT, `{plan, isAgent, filePath}`, no `is_error` |
| **Refused** | a plain STRING starting `"Error: "` |
| **`EnterPlanMode`** (1 call in the corpus, input `{}`) | `{message}` |

So the TYPE is the verdict and the prose never has to be read — the tool_result text is a fixed template with the plan glued onto the end either way.

**The plan is written in up to five places per approval**: the call's input, the tool_result text, `toolUseResult.plan`, the `~/.claude/plans/<slug>.md` file, and a `planContent` copy if a compaction follows. **The FILE is the one that lies**: it is named after the session slug and **overwritten**, so a session that planned twice keeps only its latest (`quiero-que-planifiques-la-playful-pearl.md`, two approvals a day apart, only the second survives). The transcript is the archive; any UI linking to the file must say which it is showing.

**The input shape moved.** Every archived call carries `{plan}`; **2.1.233 sends `{plan, planFilePath}`**, and the tool's description now says the model should have "finished writing your plan to the plan file" first — so a future version sending NO plan at all is the direction of travel. Read the input, then `toolUseResult.plan`, then the file. The SDK's `ExitPlanModeInput` already declares no `plan` field (only a deprecated `allowedPrompts`), while `ExitPlanModeOutput` declares `{plan, isAgent, filePath?, planWasEdited?}`.

**A refusal from the app is not recorded like a refusal typed in a terminal.** Interactively: `toolDenialKind: "user-rejected"` plus a `userFeedback` field. Through the SDK's `canUseTool` deny: `toolDenialKind: "permission-rule"`, **no `userFeedback` at all**, and the message inside `toolUseResult` as `"Error: <message>"`. Reading only the field loses every note sent from this app — `planFeedback` reads both and drops the generic refusals (`The user declined.`, `The user doesn't want to proceed with this tool use…`), which say nothing about why.

**The window is marked by `attachment` lines, not by the sidecars**: `plan_mode` (entry, `{reminderType, isSubAgent, planFilePath, planExists}`), `plan_mode_reentry`, `plan_mode_exit` and `plan_file_reference` — the last carrying the whole plan inline in `planContent`, re-injected beside a `compact_boundary` so it survives the compaction. All four have a uuid and a timestamp.

- **`plan_mode_exit` is the trap: 60 of them against 11 entries.** It also fires on the first prompt of every CLI run, in sessions that never planned at all — `b343d4ac` has four and only one is real. **An exit means something only while an entry is open.**
- **`permissionMode` on the line is the only per-turn record with a clock** (`"plan"` on 18 user lines across 12 sessions; it appears on no assistant line). The `permission-mode` sidecar says the same with no uuid and no timestamp, so it can only be read positionally — and **`type: "mode"` is something else entirely**: `"normal"` in 1993 of 1993 lines, the editor mode, never `plan`.
- The plan-mode system reminder ("Plan mode is active…") is **never written to disk**: it is injected into the model's context at request time. A UI wanting that banner has to write its own.
- `ExitPlanModeV2` exists in the 2.1.233 binary — with an HTML `<section>` plan format — behind a feature gate that is off, and appears nowhere in the corpus. Do not build for it; just do not break on it.

### What the IDE does with a plan

Read out of the installed `anthropic.claude-code` extension and the CLI binary, because it is the only description of this that exists — and because our own panel had to decide the same things.

**The plan is a webview of its own** (`claudePlanPreview`, opened `ViewColumn.Beside`), not a document with a comment API: the markdown is rendered to HTML and, on `mouseup`, a selection puts a floating *Comment* button under itself. Submitting posts `{id, selectedText, sectionHeading, comment}` — **the anchor is the selected text plus the nearest `h1`-`h6` above it, never a line number** — and the passage is wrapped in a numbered `<mark>`. The chat card then lists them with an × each.

**They leave as prose either way**: `[Re: "<selectedText>"] <comment>` joined by newlines, into `userFeedback` on approval and behind `Comments on the plan:` in the rejection message. On the rejection side that reaches the transcript; **on the approval side it goes nowhere** — the approval tool_result is a fixed template ("User has approved your plan. You can now start coding…"), and `userComments` does not appear in the CLI binary at all.

**The one thing the CLI really does read back from an approval is the PLAN ITSELF.** `ExitPlanMode`'s call takes `plan` from its input; when it is there the CLI writes it to `plans/<slug>.md` and sets `planWasEdited`, and the tool_result echoes it under `## Approved Plan (edited by user)` instead of `## Approved Plan` — the schema calls that "the user edited the plan (CCR web UI or Ctrl+G)". **Nothing on this machine has ever done it**: 0 of the 33 archived calls carry `planWasEdited`, and every plan submitted from this app so far was sent back rather than approved, so this is read from the binary and not yet from a transcript.

### Reviewing a plan here: the panel and the store

**The reviewer is `PlanReview` and it is older than the panel.** Select a passage
and a *Comment* button appears; the remark is filed against the quote and the
nearest heading above it, never a line number — the same anchor the IDE panel
picks, for the same reason. Passages are painted through the CSS Custom
Highlight API under names of this feature's own (`plan-comment`,
`plan-comment-current`), so the find bar's passes cannot delete the set.

**What was added is memory and reach.** The stack lived in `QuestionPanel`'s
`useState`, which meant it existed only while the composer held a dialog and a
refresh emptied it. It now lives in `userdata.json` as `PlanReviewRecord`, keyed
`<sessionId>:<toolUseId>`, and both doors read it — the composer's dialog and
the rail's `Plan` panel — so the two cannot disagree.

**A plan lives in two places and the panel must not care which.** It is in the
transcript once its `ExitPlanMode` call has been answered, and in
`~/.claude/plans/<slug>.md` from the moment Claude writes it.

**The trap is that a terminal writes the line LAST.** Measured on a live session
with the approval prompt on screen: **zero** `ExitPlanMode` tool calls in its 94
transcript lines, and the plan file written four seconds before the CLI went
`waiting`. The corpus cannot show this — every archived plan was answered, which
is exactly why it has a line — and the composer cannot either, because the SDK
writes the line at submission. Built on the call's id, the panel had nothing to
show at the only moment it was wanted. (The CLI is not even consistent: in one
session the first plan's line appeared only after the answer and the second
appeared while its dialog was still up.)

**So a row is keyed on the plan's TEXT** (`planKeyOf`, FNV-1a with the length in
front, trimming INSIDE — the file ends with a newline `input.plan` does not, and
trimming at one call site only drew 906 against 907 as two rows). The file and
the transcript are the same bytes — 40 of 40 archived plans hash identically to
the file still on disk — so the two collapse into one row the moment they agree,
and remarks written while the dialog was up are still there when the plan
becomes history. Verified end to end: a stack filed against the file showed `2 ✎`
against the archived plan afterwards, with nothing migrated.

**The record still keeps no copy of the plan**, because it cannot drift under a
reader: a submitted plan is frozen in an append-only line, and the file is
rewritten only while Claude is WRITING it. That state is visible (`busy`) and
the panel shows the plan there and refuses to let anybody comment on it; while
the dialog is up the CLI is blocked. A stack whose plan has gone anyway is
listed at the foot of the panel rather than dropped — the remark carries its own
quote, so it is still readable.

- **A rejection does not mutate a plan, it adds one.** Claude submits again with
  a new `toolUseId`, so the new plan arrives with an empty stack and the old
  one's remarks stay beside the plan they were about. Nothing has to be cleared.
- **`ChatQuestion.toolUseId`** is carried anyway (the SDK hands `canUseTool` a
  `toolUseID` and this code used to keep only `suggestions`), as the fallback
  for a question whose plan text never arrived.
- **Which plan is on screen is NOT read off the composer's question** — that
  would answer "none" for the mode this app ships with. It is the composer's
  plan when there is one, and otherwise the plan file while the CLI is
  `waiting`. There is nothing finer: `waitingFor` is the CLI's own word and
  reads `"permission prompt"` for every dialog it has no name for.
- **The plan file is refetched on `live-changed`**, which is the only event that
  fires on a busy/waiting flip — and that flip is when a plan appears. Polling
  alone was not enough: TanStack pauses `refetchInterval` while the tab is
  hidden, so a window left in the background never saw the plan at all.
- **Only a refusal can carry remarks**, so the panel's exits are *send* (the
  composer is holding the question — `chatAnswer` with `keep-planning`) and
  *copy* (anything else, pasted into the CLI's own box). Approving with remarks
  pending is refused rather than allowed to drop them.
- **`commentsFeedback` lives beside `parsePlanFeedback`** in `web/src/lib/plans.ts`
  — writer and reader of the same wire format, one home, and checkable without a
  browser.
- **The reader may not cut on a newline, because the newlines do not survive.**
  A stack pasted into the CLI's own box goes through a pseudo-terminal, where a
  pasted line break arrives as **``** — measured on a real refusal:
  `"Comments on the plan:[Re: …] saludo_y_hora[Re: …] el fichero de readme"`.
  Cutting on `
` found one entry, so the card said *1 comment* and printed the
  second's raw `[Re: "…"]` inside the first's text. Carriage returns are
  normalised and the split stays on the LINE — cutting at every marker fixes the
  same thing and eats a remark that merely quotes the format. Claude itself was
  unaffected: the `` version was acted on correctly, both remarks included.
- **The offsets get a safety net, not a subsystem** (`web/src/lib/planAnchors.ts`).
  A submitted plan cannot drift, but the offsets index the RENDERED markdown,
  which is this app's output: so the quote is verified rather than trusted, and a
  passage that cannot be found is listed and marked instead of painted over the
  wrong sentence.
- **Its event is `plan-reviews-changed`, carrying the session id**, and it never
  invalidates `['session', id]` — the star's rule, and what lets a stack written
  on the desktop appear on the phone mid-review.

A plan is also the one piece of tool input that IS indexed — see [AI_SEARCH.md](AI_SEARCH.md).

The Plans page orders itself with the same control as the Starred page (`askedAt`, a direction, grouping by session) — see [AI_VIEWER.md](AI_VIEWER.md). `/api/plans` still answers newest-first, which is what the page opens on.

## Verify

[AI_TESTING.md](AI_TESTING.md) — checks 22 (subagents), 23 (plan mode), 24 (answered questions, drawings and notes).

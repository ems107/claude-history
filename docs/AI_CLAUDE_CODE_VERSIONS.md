# Claude Code versions — what changed upstream, and what we did about it

**Load this when:** Claude Code has shipped versions newer than the first one below, or something that used to work broke after a CLI update.

This app reads a format nobody documents and runs a CLI that ships almost every day, so it falls behind without noticing. This file is what stops that: every published Claude Code version from the baseline up, newest first, with what in it reaches this app and what was decided about it. How a round is carried out — the sources, the triage, the corpus check — is the `review-claude-code-versions` skill ([`.claude/skills/review-claude-code-versions/SKILL.md`](../.claude/skills/review-claude-code-versions/SKILL.md)); this file holds only what the rounds found.

## Invariants

- **The first version heading below (`## X.Y.Z`) is the newest version reviewed.** There is no other marker: that heading is the answer to "up to where are we". Nothing assumes the `2.1.` prefix — the next version may well be `2.2.0`.
- **Every published version from the baseline up has an entry**, even if all it says is that nothing applies. A missing version means NOT REVIEWED, never "nothing there".
- **Newest first.** A round adds its entries above the previous top, newest of the round first.
- **An entry records a decision, never how something works.** The fact goes to its area doc (`AI_TRANSCRIPTS.md`, `AI_RUNNING_CLAUDE.md`, …) and the entry links to it — one home per fact.
- **Entries are edited, not appended to.** When a decision changes — a `pending` settled, an `implement` landed — the entry is updated where it is, and Open decisions follows.
- **Baseline: 2.1.268.** Nothing older was ever reviewed as a whole. What the repo knows about earlier versions was measured one bug at a time, and lives in the area docs.

## Decisions

| Decision | Means |
| --- | --- |
| `implement` | the app will do something about it, and it stays under Open decisions until the commit that does it is linked here |
| `tolerate` | nothing to support, but it must not break anything — and it was checked that it does not |
| `not applicable` | it was a candidate, and it does not reach this app |
| `pending` | it needs a decision or a measurement, and stays under Open decisions until it has one |

Each item also names the **area** it touches: `reads` (what is on disk in `~/.claude` and the other folders this app reads), `runs` (the CLI and the SDK this app spawns: flags, modes, the renderer, the environment, usage limits) or `idea` (something new this app could build on — a datum worth drawing, a feature worth offering, a new way in). **Ideas are half of what a round is for**, not a by-product: what Claude Code adds is what this app can grow from, and a round that only reports what could break has done half its job.

An item reads `- **[decision · area]** what changed, quoting the changelog where it helps — why it matters here — link.` A finding the changelog never mentions is filed under the version the corpus first shows it in, marked *(corpus)*.

## Open decisions

Every `pending` item, and every `implement` whose commit is not linked yet, grouped by what it asks for. An item that later versions extended says which; the extensions are written in those versions' entries.

**To fix**

- [2.1.317 — the Scratchpad panel, blind since the temp folder moved](#21317) — implement
- [2.1.321 — Fable 5.2 has no price](#21321) — implement
- [2.1.319 — server-side MCP tasks are never counted as running](#21319) — implement
- [2.1.325 — only a final status ends a task](#21325) — implement
- [2.1.326 — Windows paths lose a backslash in the conversation](#21326) — implement
- [2.1.327 — `/tui classic`](#21327) — implement
- [2.1.334 — pasted text drawn as raw tags](#21334) — implement

**To build**

- [2.1.303 — how each tool call was approved](#21303) — implement; extended by [2.1.314](#21314), [2.1.323](#21323), [2.1.334](#21334), [2.1.335](#21335), [2.1.347](#21347), [2.1.348](#21348)
- [2.1.303 — how long Claude thought](#21303) — implement
- [2.1.303 — the share of the context window, where it can be known](#21303) — implement; extended by [2.1.336](#21336), [2.1.345](#21345)
- [2.1.276 — messages between sessions, drawn as such](#21276) — implement; extended by [2.1.323](#21323), [2.1.333](#21333)
- [2.1.285 — open a session in Claude Desktop](#21285) — implement; extended by [2.1.333](#21333) (its floor), [2.1.347](#21347)
- [2.1.290 — background sessions, told apart](#21290) — implement; extended by [2.1.349](#21349)
- [2.1.295 — the embedded terminal's state from OSC 7501](#21295) — implement; extended by [2.1.326](#21326) (its floor)
- [2.1.287 — a claude-history mod for Claude Code itself](#21287) — implement, last of all by the user's choice; extended by [2.1.323](#21323), [2.1.333](#21333)
- [2.1.304 — the tools called before a compaction](#21304) — implement; extended by [2.1.333](#21333)
- [2.1.292 — each subagent's effort in the ⑂ panel](#21292) — implement; extended by [2.1.318](#21318), [2.1.327](#21327)
- [2.1.328 — each finding's severity, label and branch](#21328) — implement
- [2.1.333 — how long each open session's cache has left](#21333) — implement
- [2.1.349 — how long a call waited, and how long it ran](#21349) — implement
- [2.1.326 — a hooks panel](#21326) — implement
- [2.1.352 — the Revision panel, one tab per repository](#21352) — implement
- [2.1.339 — which account and organization each session ran on](#21339) — implement
- [2.1.339 — the live output of a running background command](#21339) — implement
- [2.1.327 — say where a transcript has a hole](#21327) — implement
- [2.1.334 — lists of records drawn as a table](#21334) — implement
- [2.1.336 — links and paths you can click in the embedded terminal](#21336) — implement

**To measure**

- [2.1.329 — whether a lone `Monitor` still holds the pid file at `shell`](#21329)
- [2.1.319 — whether `/context` snapshots still parse, after 2.1.319 and 2.1.332](#21319)
- [2.1.341 — what a rewind on Windows writes when it stops a background command](#21341)
- [2.1.341 — words typed on a plan approval](#21341)
- [2.1.346 — background MCP results saved to a file](#21346)
- [2.1.323 — a transcript that shrinks in an ordinary session](#21323)

**To decide**

- [2.1.332 — compaction summaries counted as prompts](#21332): left alone deliberately before; the CLI fixing its own copy is the reason to ask again
- [2.1.330 — the Stats page's days in local time](#21330)
- [2.1.319 — a "safe unattended" start](#21319)
- [2.1.318 — say when the sign-in ends](#21318)
- [2.1.317 — resume with the session's own flags](#21317)
- [2.1.333 — prompts typed and never sent](#21333)
- [2.1.325 — active days and streaks on the Stats page](#21325)
- [2.1.339 — a session's title history](#21339)
- [2.1.345 — name a model switch made by safeguards](#21345)

## Rounds

| Date | Range | Installed | Notes |
| --- | --- | --- | --- |
| 2026-12-17 | 2.1.314 → 2.1.352 | 2.1.352 | 32 published versions, 4,152 bullets, 892 of them for other surfaces, triaged in eight parallel slices. 2.1.313, 2.1.315, 2.1.320, 2.1.324, 2.1.338 and 2.1.342–2.1.344 were never published. The corpus has lines from every published version of the range, thinly for 2.1.321 (36) and 2.1.339 (144). The binaries are compiled ahead of time from 2.1.339, so the bundle gave strings only and the temp folder's names were measured on the corpus. |
| 2026-10-28 | 2.1.268 → 2.1.312 | 2.1.312 | The catch-up round that started the register: 42 published versions, ~3,000 bullets. 2.1.279, 2.1.297 and 2.1.298 were never published. The corpus has no transcript written by 2.1.283–2.1.302, so every shape those versions introduced first shows up at 2.1.303. |

## 2.1.352

112 bullets, 19 for other surfaces.

- **[implement · idea]** **The Revision panel, one tab per repository.** "Added tabs to `/diff` for your session's repositories, such as one added with `/add-dir`, and `/diff` support for sessions started in a folder that holds several repositories". The panel resolves one repository, from the session's first `cwd` (`routes/revision.ts`). It would offer every repository the session worked in: the folders it added, the later `cwd`s, and the clones under a folder like `C:\Users\Edgar\Git`. [2.1.328](#21328) fixed the CLI's `/diff` for a command that moved into another repository, the same case.
- **[implement · idea]** "Added `/code-review --stack` …, with findings grouped by branch". `ReportFindings` gains `branch` in this version, part of [2.1.328](#21328)'s findings item: the card groups by branch when a review covered a stack.
- **[tolerate · runs]** "Fixed being signed out when another program starts Claude Code and stops it right after its first answer, while your login is being renewed". That is the auto-reload exactly: one `claude -p` turn, sent on purpose when the token is `auth-stale` (`core/autoReload.ts`). Fixed upstream and installed, so there is nothing to change.
- **[tolerate · reads]** Transcripts growing by gigabytes because "every compaction saved another list of all tool calls". The largest `compactMetadata` over the 89 boundaries here is 11 KB.
- **[tolerate · reads]** Fast mode on more providers. A `fast` reply would be priced at the standard rate, since nothing reads `usage.speed`. All 171,772 occurrences here say `standard`.
- *Not applicable:* headless and SDK resumes losing the conversation (the composer is retired); workflow agents continuing after a limit instead of starting over (same run folder and journal); `claude purge` and similar paths; a transcript briefly locked by antivirus (the app opens transcripts with shared access, [2.1.282](#21282)); a blank plan in plan mode; `claude --bg --resume` copies.

## 2.1.351

1 bullet ("Bug fixes and reliability improvements"); nothing reaches this app.

## 2.1.350

1 bullet ("Bug fixes and reliability improvements"); nothing reaches this app.

## 2.1.349

87 bullets, 18 for other surfaces.

- **[implement · idea]** **How long a call waited, and how long it ran.** *(corpus)* A `call-started` line is written when a tool call really starts ([Transcripts](AI_TRANSCRIPTS.md#line-types)), on average a fraction of a second after its `tool_use` line and up to 88 s after it. So a call's wall time splits into waiting (a permission prompt, its turn behind other calls) and running. The call's row could show both, and a call that started and has no result could say it was cut off.
- **[tolerate · reads]** *(corpus)* The `call-started` line itself carries no `message`. The deep scan and the task reader read `user` and `assistant` lines only, so they skip it, and `13aae329` opens and draws. *(corpus)* `queue-operation.stoppedTaskId`, `system.pendingWorkflowCount`, `attachment:hook_success`: `2bdf6036`, `6a48428b` and `b2bb3918` open and draw.
- **[implement · idea]** Background sessions are now told to use `claude respawn` to pick up an update. This extends [2.1.290](#21290) (background sessions, told apart): a live session whose CLI is older than the installed one could say so ("runs 2.1.346; `claude respawn` restarts it on 2.1.352"), since every line carries `version`.
- **[not applicable · reads]** Subscribing to MCP servers' events (opt-in beta). How an event is written is unknown and none are here; revisit if a subscription is ever turned on, because a line with no `origin` counts as the user's.
- *Not applicable:* the subagent limit going from 20 to 64 (the ⑂ panel's load grows with it, nothing breaks); an agent stopped with Ctrl+C and resumed files a second report, which [Subagents](AI_AGENTS_QUESTIONS_PLANS.md#subagents) already handles.

## 2.1.348

104 bullets, 17 for other surfaces.

- **[tolerate · reads]** "Fixed 'No transcript found for agent ID' when Claude messages an earlier subagent after `/branch`". If forks start carrying copies of the parent's agent transcripts, every reader of `subagentDirs` would count them twice. Checked: no agent file is duplicated across sessions here.
- **[tolerate · runs]** `CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP`, and in this range `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`, `CLAUDE_CODE_WEB_SEARCH_MODEL` and `CLAUDE_CODE_SUBAGENT_EFFORT`. `cleanEnv()` (`util/launcher.ts`) strips every `CLAUDE_CODE_*` variable from what the app starts, on purpose: an inherited marker makes the child stop persisting its transcript. So a switch set in Windows' environment reaches a real terminal but not the embedded one. Set through `settings.json`'s `env`, it reaches both.
- **[implement · idea]** "Commands with pipes or `&&` can now be allowed for the session, not just once". This extends [2.1.303](#21303) (how each call was approved): the mark shows `permissionDecision.grantScope`.
- **[tolerate · reads]** *(corpus)* `user.acceptedSuggestion`, `user.toolCallEnded` (`stopped_before_run` / `stopped_during_run`): `b2bb3918` and `5722ff91` open and draw. `toolCallEnded` belongs to [2.1.323](#21323)'s extension of 2.1.303.
- *Not applicable:* new keys to select text and open links in fullscreen; the CRLF and shell-variable permission regressions.

## 2.1.347

109 bullets, 24 for other surfaces.

- **[implement · idea]** `/code-review` findings "about security or your `REVIEW.md` are labeled, and 'Important' is gone". Part of [2.1.328](#21328)'s findings item: the label is a chip.
- **[implement · idea]** VS Code now shows "the minutes left on the prompt cache". Part of [2.1.333](#21333)'s countdown.
- **[implement · idea]** "A prompt to allow an action that auto mode blocked, shown when Claude stops without it" (`ctrl+x y` / `ctrl+x o`). This extends [2.1.303](#21303): name a session that stopped on a block, and list the blocked calls. The badge already shows the new `waitingFor` as the CLI writes it.
- **[implement · idea]** "A prompt … before a conversation continues on a different account or organization" (VS Code and background sessions). Part of [2.1.339](#21339)'s account per session.
- **[implement · idea]** `/desktop` and `claude --desktop` for API-key and Console accounts. This extends [2.1.285](#21285): the way out to Claude Desktop is no longer for claude.ai accounts only.
- **[tolerate · reads]** *(corpus)* `heldToConnectors` on lines of every role, `attachment:auto_mode_rules`, `user.textAuthors`: `8590040c` and `14974e38` open and draw.
- *Not applicable:* Explorer windows the CLI opened out of sight (the app's own launches are in [Windows](AI_WINDOWS.md)); `/rewind` leaving agents running; an old copy of a Desktop conversation in a worktree (none here).

## 2.1.346

83 bullets, 16 for other surfaces.

- **[pending · reads]** **To measure: background MCP results over 50,000 characters, saved to a file.** The pointer would land inside the notification's `<result>`. The app links offloaded output only on a `tool_result` (`persistedOutputPath`, or a `.txt` path in its text), and the deep scan reads only `persistedOutputPath`, so such a file would be neither opened nor searched. 430 MCP calls here were moved to the background, and none has had a result that large yet.
- *Not applicable:* "Summarize from here" placed before an earlier summary (none here).

## 2.1.345

105 bullets, 18 for other surfaces.

- **[implement · idea]** "Fixed background hooks failing silently". Part of [2.1.326](#21326)'s hooks panel.
- **[implement · idea]** "Added `model` and `context_window.context_window_size` to what tool, permission and Stop hooks receive". This extends [2.1.303](#21303) (the share of the context window): the CLI states the window in use, the figure that item has to get per model. It is also a datum for [2.1.287](#21287)'s mod.
- **[pending · idea]** **To decide: name a model switch made by safeguards.** "Automatic model switching for messages that safeguards flag as cryptanalysis: Fable 5.2 switches to Fable 5.1, and Opus 5.5 to Opus 5". The re-cache it causes reads `model-changed`. It could say "safeguards moved this reply to Opus 5" (`message.safeguard_results` is on disk since [2.1.318](#21318)). This extends the landed [2.1.280](#21280).
- **[implement · reads]** *(corpus)* `attachment:dynamic_skill`, read for [what a session was given](AI_TRANSCRIPTS.md#what-a-session-was-given): it names the folder a project's skill came from. **[tolerate · reads]** Calls planned beside a question no longer run, and come back with `toolDenialBeforeRun` (6 lines since 2.1.331): `14974e38` draws them as calls that did not run.
- *Not applicable:* resuming failed or stopped workflows with `p`; the fast-mode credits notice; `/release-notes` renamed `/changelog`; Stop ending a command "Send now" had moved to the background.

## 2.1.341

90 bullets, 19 for other surfaces.

- **[pending · reads]** **To measure: on Windows a rewind now stops background commands.** "Fixed commands that Claude runs continuing after you quit the app, and background commands after you rewind". The task count is built on the opposite rule, that a rewind leaves them running ([Background tasks](AI_TRANSCRIPTS.md#background-tasks)). If the stop writes no notification, a command launched on an undone branch stays counted until the pid file says `idle`.
- **[pending · reads]** **To measure: words typed on a plan approval.** "If you start typing while 'Yes' is selected, your words now go to Claude as feedback". `toPlanOutcome` and the enricher write `feedback: null` on every approval, so the plan card would drop them if they are recorded on the approval. None of the 23 plan answers written here since 2.1.317 carries any.
- **[implement · idea]** *(corpus)* `attachment:hook_additional_context` and `hook_blocking_error`: part of [2.1.326](#21326)'s hooks panel.
- **[tolerate · reads]** *(corpus)* `assistant.attributionPlugin`, `user.invokedSkill`, `user.queueOrigin`, `user.toolResultForClaude`: `2979e99c`, `3d793c4d`, `08bcf4a7` and `614a9df0` open and draw.

## 2.1.340

75 bullets, 18 for other surfaces.

- **[tolerate · reads]** *(corpus)* `user.brief` (`asked` / `other`, on a subagent's first lines): the agent drawers of `4c0ff8a5` open and draw.
- *Not applicable:* Code Mode closing questions early ([2.1.323](#21323)); messages missing after a CLI killed mid-reply (the app kills with `taskkill`, and the tree walk is unchanged); `claude respawn --all` (part of [2.1.349](#21349)'s item).

## 2.1.339

123 bullets, 50 for other surfaces.

- **[implement · idea]** **Which account and organization each session ran on.** "A prompt in the terminal before a conversation continues on a different account or organization than it started on, with options to exit, change login or continue in a copy". *(corpus)* `api-request.account` (since [2.1.337](#21337)), `attachment:credential_org` and `compactMetadata.preCompactOrganizations` say which account a session ran on. It could be on the header, and a filter and a split on the Stats page. Two parts of the same work:
  - warn before an embedded terminal or "Resume" when the CLI will ask;
  - after "continue in a copy" the CLI writes a NEW session while the terminal, the writer guard and the bell follow the old id, the handover `/new` already needed.
- **[implement · idea]** **The live output of a running background command.** "Added View live output to running commands in Remote Control sessions". From the working row's "N tasks", open the tail of the task's `.output` file and follow it, the way an agent's transcript is followed. The file is in the temp folder ([Transcripts](AI_TRANSCRIPTS.md#the-temp-folder-tempclaude)), named by the launch result.
- **[pending · idea]** **To decide: a session's title history.** "[VSCode] Added a way for Claude to rename its session". Every `custom-title` and `ai-title` is re-appended through a session's life, so the Lineage panel could say what a session was called before.
- **[tolerate · runs]** "Changed the binaries for every platform to be compiled ahead of time". The bundle still holds its strings (`rg -a` finds 43 `scratchpad` in 2.1.352), but its code is no longer readable. The review method says so ([the skill](../.claude/skills/review-claude-code-versions/SKILL.md)).
- **[tolerate · reads]** Long temp paths where `%TEMP%` has an 8.3 name: `%TEMP%` is long on this machine.
- *Not applicable:* `/btw` re-caching after a break (fixed upstream; none here was named); the desktop app's automatic "continue" (none here); typed answers on multiple-choice options; permission prompts waiting while a message is unsent; the `∷` mark (no report of a missing glyph; [The phone](AI_MOBILE.md) says how to add one).

## 2.1.337

120 bullets, 26 for other surfaces.

- **[tolerate · reads]** "Fixed read-only helper processes of the IDE extensions and the desktop app showing up as sessions". They registered in `sessions/`, which `core/live.ts` reads as live. Fixed upstream: on 2026-12-17 every file in `sessions/` was an ordinary `kind: interactive` CLI.
- **[tolerate · reads]** *(corpus)* `api-request.account` ([Transcripts](AI_TRANSCRIPTS.md#line-types)), `toolLimits` on lines of every role: `2979e99c` and `b2bb3918` open and draw.
- *Not applicable:* `←` opening the agents view on the first press; "Run in background" for a skill (Desktop, cloud and Remote Control); the mods' new pane options (all part of [2.1.287](#21287)).

## 2.1.336

182 bullets, 88 for other surfaces.

- **[implement · idea]** **Links and paths you can click in the embedded terminal.** "Added clickable file names and labelled links in Claude Code Desktop's terminal". Today xterm draws nothing as a link, with one exception: a link the CLI sends with OSC 8 opens in a new tab after the browser's own `confirm()` ("WARNING: This link could potentially be dangerous"), xterm's default when no `linkHandler` is set. This would add the rest:
  - a plain URL opens;
  - a path, with or without a line, opens in the app's file column;
  - an OSC 8 link opens without the warning.
- **[implement · idea]** "Fixed the status line's `used_percentage` … to count against the auto-compact window". This extends [2.1.303](#21303) (the share of the context window): the share the CLI shows is of the auto-compact window, readable per model from `settings.json` ([Compaction](AI_COST_AND_CONTEXT.md#compaction)), so the curve can draw that threshold as a line.
- *Not applicable:* the line when automatic compaction gives up (none here); the mods' long-lived child process (part of [2.1.287](#21287)).

## 2.1.335

125 bullets, 36 for other surfaces.

- **[implement · reads]** *(corpus)* **The scratchpad's second move**: from this version, `%TEMP%\claude\s\<12 digits>\scratchpad`, with no session id in the path. It is part of [2.1.317](#21317)'s fix ([Transcripts](AI_TRANSCRIPTS.md#the-temp-folder-tempclaude)).
- **[tolerate · reads]** *(corpus)* `attachment:critical_system_reminder`, a second copy of a task notification. Every task id it names also arrives in the envelopes the app reads ([Transcripts](AI_TRANSCRIPTS.md#task-notifications)), and `4c0ff8a5` draws it as nothing.
- **[implement · idea]** *(corpus)* `user.toolResultRemedy`: why a call was refused, and what would let it run. This extends [2.1.303](#21303).
- **[tolerate · reads]** *(corpus)* `assistant.streamCutCause: "watchdog"` with `truncatedAfterOutput`: `b2bb3918` opens and draws.
- **[tolerate · reads]** "Fixed `/exit` in an idle terminal hiding turns made in another terminal". The app walks `parentUuid` from the last line as the CLI did, so such a file would fold real turns as rewound. None of the 10 `/exit` lines here strands anything.
- *Not applicable:* the `Interrupt` hook and the mods' `session.stop` source (part of [2.1.287](#21287)); Remote Control's stale "waiting".

## 2.1.334

283 bullets, 143 for other surfaces.

- **[implement · reads]** **Pasted text is drawn as raw tags.** "[VSCode] Fixed raw `<pasted_content>` tags showing in prompts after forking or rewinding a session". The tag is in the CLI's own transcripts: 87 prompts here, from 2.1.277 on ([Transcripts](AI_TRANSCRIPTS.md#line-types)). Nothing in the app knows it, so it reaches the prompt bubble, the previews, the title fallback, the Prompts page and the search index as written. It would be drawn as a folded block holding the paste, and left out of titles and previews. The first round missed it.
- **[implement · idea]** **Lists of records drawn as a table.** "[VSCode] … JSON lists of records show as tables". A tool result that parses as a JSON array of flat objects, such as Jira issues or SQL rows from the MCP servers here, is shown as raw text today. It would be a table in `ToolBlock`.
- **[tolerate · reads]** "Changed auto-compact's per-model auto setting to near 400K on most current 1M models". More compactions, whose cost the transcript does not record ([Compaction](AI_COST_AND_CONTEXT.md#compaction)). `048b6831` compacted at 368,727, and its `system` / `informational` notice draws. This machine now pins 1M per model.
- **[implement · idea]** *(corpus)* `user.toolResultFileRefusal`: why a failed Read or Edit failed ("text to replace not found", "no change"). This extends [2.1.303](#21303).
- **[tolerate · reads]** *(corpus)* `assistant.staysIfReplyIsCut`, `assistant.namesPlanFile`, `system.tag`: `b2bb3918`, `ce638f5a` and `048b6831` open and draw.
- *Not applicable:* Code Mode's empty tool rows ([2.1.323](#21323)); the `/config` row for the auto-compact window; `modelPricing` gaining 5m, 1h and long-prompt rates (Claude Code's own table, not this app's).

## 2.1.333

268 bullets, 78 for other surfaces.

- **[implement · idea]** **How long each open session's cache has left.** "Added `promptCache` to a mod's `$.session.usage()`…: whether the prompt cache is warm, when it expires and why it last missed". The app can work it out today from the last request's time, its TTL and the context it carried. "Warm, 23 min left" or "cold: the next prompt re-caches 310k tokens, about $2.50" would go on the row, the header and beside the terminal, where today `cacheClockOf` only speaks when a terminal is closed. VS Code shows the minutes too ([2.1.347](#21347)).
- **[pending · idea]** **To decide: prompts typed and never sent.** "Fixed most prompts typed while Claude was working being lost from history when Claude Code exited before sending them". `history.jsonl` now keeps prompts that never reached a transcript, and the Prompts page lists them as prompts of their session. They could be marked "typed, never sent", with a copy button.
- **[implement · idea]** The mods gain pieces the [2.1.287](#21287) mod would use, so this extends it:
  - `$.session.load` to switch the CLI to another session between turns;
  - a `session.state` event for exact busy, waiting and idle transitions;
  - `wait: false` on `$.prompt.submit`, to send the panels' remarks straight into a running turn;
  - `$.state` with terminal focus, so the bell keeps quiet for a terminal in front of you;
  - toasts that can be replaced;
  - `promptCache`;
  - `$.http.stream`.
- **[implement · idea]** "Changed compaction so that uploaded files, downloads and saved tool results are no longer re-attached afterwards". This extends [2.1.304](#21304): at each compaction, list the files Claude had read and no longer has in front of it.
- **[implement · idea]** "A notice when a held message from another session expires unanswered". This extends [2.1.276](#21276): a message between sessions is drawn with its fate.
- **[implement · idea]** "Windows: Fixed `/desktop` and `claude --desktop` sometimes starting Claude Desktop without showing its window". This extends [2.1.285](#21285): the button needs a CLI from this version on, or Desktop may start out of sight.
- **[tolerate · reads]** *(corpus)* `user.toolResultScreened`, `user.usageLimitNote`: `0502ab9d` and `3bed5419` open and draw.
- *Not applicable:* stopping one agent of a workflow; a workflow agent run twice when messaged (no agent file is duplicated here); Bash diffs giving up after 8 slow tries in very large repositories.

## 2.1.332

150 bullets, 30 for other surfaces.

- **[pending · reads]** **To decide: compaction summaries are counted as prompts.** "[VSCode] Fixed the compaction summary showing as your own prompt, and in Rewind and prompt history, after reloading, resuming or forking". The same happens here, and it is known. The viewer gives the summary its own panel, while the enricher, the search index and `/api/prompts` still count it as a prompt and index it as the user's words: 89 summaries in the corpus. [Compaction](AI_COST_AND_CONTEXT.md#compaction) records that this was left alone deliberately, because fixing it re-enriches the whole corpus and moves the numbers on the list, the stats and the Prompts page. The CLI having fixed its own copy is the reason to ask again.
- **[pending · reads]** **To measure: `/context` after "shorter output in fullscreen"**, together with [2.1.319](#21319)'s change to what it re-injects.
- **[tolerate · reads]** *(corpus)* `api-request.thread` and `echoWireToolInputs`. 7,700 requests sampled across every version from 2.1.303 to 2.1.352 rebuild with no message left unresolved ([Transcripts](AI_TRANSCRIPTS.md#line-types)).
- **[implement · idea]** "A warning in VS Code and Desktop's Code tab when part of a session couldn't be saved", and resumes "freezing for seconds when a transcript holds many damaged lines". Part of [2.1.327](#21327)'s item: say so where a transcript has a hole or damaged lines.
- **[tolerate · runs]** Idle compaction no longer skipped for subscribers under their weekly limit. It is off on this machine ([2.1.299](#21299)).
- **[tolerate · reads]** *(corpus)* `user.holdsPersonsWords`, `user.sentAtMs`: `3bed5419` and `026d2dd3` open and draw.
- *Not applicable:* skills from MCP servers (`server:skill` names are taken like any other); "Always deliver" for held messages; the footer line after a safeguards switch (part of [2.1.345](#21345)'s item).

## 2.1.331

135 bullets, 78 for other surfaces.

- **[tolerate · reads]** *(corpus)* `user.rowSource` (`recorded` / `harness` / `local`), `user.notificationsRead`, `user.toolDenialBeforeRun`. `origin.kind` still decides who wrote a line. Measured: every `harness` line is `isMeta`, a notification or a stop marker, and every `local` one a typed prompt, a slash command or an `isMeta` image note. `12e71d3d` and `76c71cfe` open and draw.
- *Not applicable:* Code Mode on more providers ([2.1.323](#21323)); a VS Code fork overwriting the original's plan file; `@file#10-12` mentions.

## 2.1.330

142 bullets, 28 for other surfaces.

- **[pending · idea]** **To decide: the Stats page's days in local time.** "Fixed `/stats` counting new activity in UTC days instead of your local time zone". The app counts in UTC, so work between midnight and 01:00 or 02:00 in Spain lands on the day before: `dayOf` in the enricher, and the range on the Stats page.
- **[tolerate · reads]** *(corpus)* `user.turnPromptId`: `8ead9904` opens and draws.
- *Not applicable:* `--resume` on a last line with a bad timestamp; `/loop` and recurring tasks running 30 days ([2.1.329](#21329)); a running MCP task followed into a background session; VS Code's `/fork`.

## 2.1.329

130 bullets, 17 for other surfaces.

- **[pending · reads]** **To measure: whether a lone `Monitor` still holds the pid file at `shell`.** "Changed Stop and SubagentStop hooks to list a Monitor's script as `monitor`, not `shell`". The bullet is about hooks, but the count drops every monitor when the status is a plain `idle`, on the strength of a measurement made on 2.1.319 ([Background tasks](AI_TRANSCRIPTS.md#background-tasks), rule 5). Measure it once more on the current CLI.
- **[tolerate · runs]** Saved scheduled tasks still run on `--resume` of their own session, and "Exit and stop tasks" ends them, while the app ends a terminal with `taskkill`. Checked: every `session_cron_carry` here is `{tasks: []}`, so no session here holds one.
- **[not applicable · idea]** A session's scheduled tasks, `/loop`s and wake-ups on its row ("idle · wakes 14:05"). Proposed in the 2.1.314–2.1.352 round and not chosen.
- *Not applicable:* the single background count in the CLI's footer; `/teleport` starting a new session; cut-off plans and questions read as refused on resume (none here).

## 2.1.328

144 bullets, 3 for other surfaces.

- **[implement · idea]** **Each finding's severity, on the findings card.** "Changed `/code-review` to mark each finding Important, Pre-existing or Nit on most models". `ReportFindings` has offered `severity` (`important` / `pre_existing` / `nit`) since this version, and `branch` since [2.1.352](#21352) ([Transcripts](AI_TRANSCRIPTS.md#line-types)). `findings.ts` drops both. The card would show a chip, fold the nits and group by branch, with [2.1.347](#21347)'s labels beside them. No call is on disk to build against yet, so it needs a fresh `/code-review` first.
- **[implement · idea]** `/diff` leaving out work after a command moved into another repository. Part of [2.1.352](#21352)'s item.
- **[tolerate · reads]** *(corpus)* `assistant.requestSessionId`, `attachment:hook_system_message`: `2979e99c` and `e1d21068` open and draw. `requestSessionId` is also what explains [2.1.317](#21317)'s two misses.
- *Not applicable:* Alt as Esc at a permission prompt (the phone's Alt sends ESC+key, which now declines there); pasted text marked on third-party providers (the tag itself is [2.1.334](#21334)'s item).

## 2.1.327

173 bullets, 10 for other surfaces.

- **[implement · reads]** **`/tui classic`.** "Added `/tui classic` as the name for the non-fullscreen renderer". `settingsTui` (`core/sessionTerminal.ts`) accepts only `default` and `fullscreen`. A `settings.json` that says `classic` would be skipped, and the user-level `fullscreen` would force `CLAUDE_CODE_NO_FLICKER=1` over it. Read `classic` as `default`.
- **[implement · idea]** **Say where a transcript has a hole.** "Added a line when a resumed session's earlier messages can't be loaded". The viewer draws a tree that reaches a parent missing from the file without a word: 3 sessions here. It would mark the place, and count the lines that did not parse ([2.1.332](#21332)).
- **[implement · idea]** *(corpus)* `system.failedHookErrorIndexes` (on `stop_hook_summary`). Part of [2.1.326](#21326)'s hooks panel.
- **[implement · idea]** "Fixed a finished subagent resuming on the model and effort of a sibling". This extends [2.1.292](#21292): each agent's model and effort as its own lines record them. One agent here ran on two models (`agent-a42b1126`).
- **[implement · reads]** *(corpus)* `attachment:output_style`: part of [what a session was given](AI_TRANSCRIPTS.md#what-a-session-was-given). **[tolerate · reads]** `output_style_instructions`: `01367eea` opens and draws.
- *Not applicable:* a nested agent's notice reaching the main transcript outside auto mode (none here); `/status` listing broken files.

## 2.1.326

367 bullets, 17 for other surfaces.

- **[implement · reads]** **Windows paths lose a backslash in the conversation.** "Fixed Windows paths in Claude's responses losing the backslash before folders like `.claude` or `_build`". The app has the same bug, and in more places. CommonMark reads a backslash before any ASCII punctuation as an escape, so `C:\Users\Edgar\.claude` renders as `C:\Users\Edgar.claude`, `C:\a\_build` as `C:\a_build`, and `\-`, `\(` and `\#` lose theirs too. That affects answers, plans, reports and narration, on screen and when copied. The markdown renderer (`Markdown.tsx`) passes the text as it is.
- **[implement · idea]** **A hooks panel.** "Improved hook failures, blocks and timeouts in the transcript: … the reason is shown under them". What hooks did is on disk and read by nothing: `stop_hook_summary` (`hookInfos`, `hookErrors`, `failedHookErrorIndexes`) and the `hook_success`, `hook_additional_context`, `hook_blocking_error` and `hook_system_message` attachments. The panel would show which hooks ran on which turn, what context they added, and which failed or blocked and why, with a mark on the turn ([2.1.327](#21327), [2.1.341](#21341), [2.1.345](#21345)).
- **[implement · idea]** "Improved Program Status Protocol (OSC 7501) reports: background commands, monitors and MCP tasks are listed", and fixed "no status for background sessions opened with … `--resume`". This extends [2.1.295](#21295):
  - the embedded terminal could list, live and from the CLI itself, the tasks the transcript cannot see;
  - this version is the floor for that item, since every terminal here opens with `--resume`.
- **[tolerate · reads]** *(corpus)* `assistant.apiError`, `apiErrorType`, `apiErrorParams` ([Transcripts](AI_TRANSCRIPTS.md#line-types)): `21112a13` opens and draws.
- *Not applicable:* the CLI no longer counting the hand-back call among an agent's tools (the ⑂ panel still counts it: one call too many per agent that hands back); `/tui default` in a long conversation; Shift+Enter after a paste; the subagent plan card's two choices.

## 2.1.325

139 bullets, 14 for other surfaces.

- **[implement · reads]** **A status that is not an end.** "Improved MCP tasks: Claude is now told when a task is waiting for your answer", and [2.1.321](#21321)'s stopped or paused workflow. The task reader (`endedBy`, `core/taskReader.ts`) takes any `<status>` in a notification as the end of the task. A task waiting for an answer, or a paused run, would drop out of the badge, the row and the list while it is still out. The four values on disk are all ends ([Background tasks](AI_TRANSCRIPTS.md#background-tasks)), so only `completed`, `failed`, `stopped` and `killed` should end one.
- **[pending · idea]** **To decide: active days and streaks on the Stats page.** "Fixed `/stats` showing an Active days total that was one day too high". The app has the days already and draws neither figure.
- **[tolerate · reads]** *(corpus)* `assistant.madeBy` (`other` only on `<synthetic>` lines): `009b36ee` opens and draws.
- *Not applicable:* Esc on an MCP task's question meaning "answer later"; `/resume` and drive-letter case on Windows; subagents asked again after an output limit; a fork's plan when `plansDirectory` cannot take it.

## 2.1.323

294 bullets, 43 for other surfaces.

- **[not applicable · reads]** **Code Mode** ("Claude writes JavaScript to call its tools", a `REPL` tool in the 2.1.352 bundle). A script's calls are probably not `tool_use` blocks of their own, and every reader here keys on those: the diffs, the Changed panel, background tasks, the agent join. It is opt-in and off on this machine, with 0 calls in the corpus. Revisit the day it is turned on (2.1.325–2.1.340 widened it).
- **[not applicable · idea]** `CLAUDE_CODE_RESUME_HINT_COMMAND`, not chosen by the user. "A program that starts Claude Code can set [it] to have the exit hint name its own resume command". When the CLI in an embedded terminal exits, its last screen says "Resume this session with: `claude --resume <id>`", a command for a shell this terminal does not have. The app would set the variable when it starts the CLI, so the hint names the way back here instead: the session's address, or the button that restarts the terminal.
- **[pending · reads]** **To measure: a transcript can now shrink in an ordinary session.** "Fixed a case where part of a saved session could be lost on NFS or FUSE file systems when Claude Code discarded a reply". The 2.1.352 bundle holds "Skipping tombstone removal: the row stays in the session file. It is outside the last 64 KiB". So a discarded reply is cut from the end of the file, where [Transcripts](AI_TRANSCRIPTS.md#files-and-directories) says only the opt-in GC rewrites one. `core/index.ts` copes with a smaller file. `core/requestBodies.ts` starts over only when the file is smaller than what it has read, so one that shrinks and grows past that point between two reads keeps stale offsets.
- **[implement · idea]** A refused call "now shows 'Not run · rejected'", and a stopped one "says no result was recorded". This extends [2.1.303](#21303). With [2.1.335](#21335), [2.1.334](#21334) and [2.1.348](#21348), it says why a call did not run or failed, and tells a call refused before it ran from one stopped midway. With [2.1.314](#21314), it adds a "Recently blocked" list across all sessions.
- **[implement · idea]** The messages a session may send the others without a prompt go "from about 20 to 100,000". This extends [2.1.276](#21276): real messages between sessions, the fixture that item lacked, become likely.
- **[implement · idea]** Mods gain `engines["claude-code"]` and `isPromptCovered`, mods Claude writes turn on by themselves in auto mode, and mods' own tool calls raise no prompt ([2.1.321](#21321)). This extends [2.1.287](#21287): the mod could be tried from `.claude/skills` with live reload before it is packaged.
- **[tolerate · reads]** "Fixed subagent transcripts … being saved apart from the session's transcript after entering a worktree created by a `WorktreeCreate` hook or belonging to a nested repository". Checked: no session folder here holds a `subagents/` without its transcript beside it.
- **[tolerate · runs]** `MCP_SDK_GENERATION` and the v2 MCP client. The MCP panel matches log wording, and that wording is unchanged: 1,855 "Successfully connected" and 99 "Connection failed (…)" in the logs written since 10 November.
- **[tolerate · reads]** *(corpus)* `assistant.failedResponseHadNoToolCall`, `user.mcpCallNotReadOnly`: `5859d1df` and `2f19cdbe` open and draw.
- *Not applicable:* recaps that repeated earlier replies; the usage-credits menu (the badge shows the `waitingFor` it gets); Fable's weekly limit with no reset time; `/logout` in a background session; the unknown-model context window going from 200K to 1M (part of [2.1.303](#21303)'s rule: never a percentage the transcript does not support).

## 2.1.322

1 bullet; nothing reaches this app.

## 2.1.321

118 bullets, 2 for other surfaces.

- **[implement · reads]** **Fable 5.2 has no price.** "Added Claude Fable 5.2 (`claude-fable-5-2`), now the default Fable model — 1M context, $8/$40 per Mtok with $0.20/Mtok cache reads". It is missing from `DEFAULT_PRICES` (`shared/src/prices.ts`). It is also missing from the price table the release on this machine saved, so 11,648 lines of its replies are priced "—" there. Add the row at $8 / $40, $0.20 cache reads, and the usual ratios for writes: $16 for 1h, $10 for 5m. Until then a fetch from Settings brings it.
- **[implement · reads]** "Fixed Claude not being told when you stop or pause a running workflow". A paused run told with a status is part of [2.1.325](#21325)'s fix.
- **[implement · idea]** Mods Claude writes turn on without asking in auto mode, mods' tool calls raise no prompt, and headless sessions reload mods in `.claude/skills`. Part of [2.1.323](#21323)'s extension of 2.1.287.
- *Not applicable:* background notifications cut to the start and end of a long command (the join is by id, not text); reports of background agents answered in one call (each report keeps its own line); fast mode falling back to standard speed (`usage.speed` is not read, [2.1.352](#21352)); saved Fable 5.1 picks moving to `fable` (the auto-reload passes the alias).

## 2.1.319

146 bullets, 19 for other surfaces.

- **[implement · reads]** **Server-side MCP tasks are never counted as running.** "Added support for MCP tasks in the terminal: when an MCP server runs a tool call as a task, Claude Code moves it to the background right away". It says so in a sentence the task reader does not match: "started server-side task …, running in the background as task <id>", read out of the 2.1.352 bundle ([Background tasks](AI_TRANSCRIPTS.md#background-tasks)). The reader matches only "moved to the background as task". None is on disk yet. Match both.
- **[pending · reads]** **To measure: `/context`.** "Fixed `/context` sending its full visual grid to Claude on every later turn; Claude now reads only the table". That re-injected copy is what `contextSnapshot.ts` parses, and no `/context` has been run here since 2.1.265 ([`/context` snapshots](AI_COST_AND_CONTEXT.md#context-snapshots)). One run, in any session, settles it together with [2.1.332](#21332).
- **[pending · idea]** **To decide: a "safe unattended" start.** With `permissions.denyInsteadOfPrompting` (here) and `permissions.blockWritesOutsideWorkingDirectories` ([2.1.314](#21314)), passed through `--settings`, a terminal started from the phone would carry on instead of sitting on a dialog nobody sees, and could not write outside its folder. It would be an option on `+ New` and the embedded terminal.
- **[tolerate · runs]** A claude.ai login that ends now falls back to `ant auth login`, billed to a Console organization, which the usage widget would not see. Every `api-request-route` recorded here says `credential: "login"`.
- **[tolerate · reads]** *(corpus)* `api-request-route`, `session-owner.via`, `assistant.toolInputStreamMs`, `attachment:task_status` ([Transcripts](AI_TRANSCRIPTS.md#line-types)): `de0d8617` and `993dc2d1` open and draw.
- *Not applicable:* "Earlier in this session" in `/tasks` (a reopened agent files a second report, as resumed ones do); spend for gateway users in `/usage`.

## 2.1.318

84 bullets, 11 for other surfaces.

- **[tolerate · reads]** *(corpus)* `assistant.promptCacheRequested`. It agrees with the TTL each line wrote, on every line here ([The cache-write TTL](AI_COST_AND_CONTEXT.md#the-cache-write-ttl-and-why-it-is-read-per-line)).
- **[tolerate · reads]** *(corpus)* `isolation-latch` lines, `attachment:session_cron_carry`, `attachment:skill_mention`, the `SendMessage` tool, `message.safeguard_results`: `50f43a0d`, `8b4c3d30`, `473f8041`, `078a8bcd` and `3c6aeee2` open and draw.
- **[pending · idea]** **To decide: say when the sign-in ends.** "Added the date a stored claude.ai sign-in ends to `claude auth status` (`loginExpiresAt`)". The usage widget could warn days before, where today the auto-reload is the first to find out. It would mean starting `claude auth status --json`, or reading the date from `.credentials.json` if it is there (not checked).
- **[implement · idea]** "Changed subagents and teammates on a different model … to use that model's saved effort level". With [2.1.316](#21316)'s `CLAUDE_CODE_SUBAGENT_EFFORT`, this extends [2.1.292](#21292): an agent's effort is read off its own lines, never inherited from the session's.
- *Not applicable:* a login past its time limit (the auto-reload records a run that fails as failed); background subagents moving commands to the background after 3 minutes (such a command holds the session in `shell`, which the count already reads); dropped thinking on resumes of sessions from 2.1.286 or earlier.

## 2.1.317

87 bullets, 12 for other surfaces.

- **[implement · reads]** **The Scratchpad panel finds nothing for any session written since this version.** "Windows: Fixed the session scratchpad and other temporary paths growing with your project's path length". The scratchpad moved from `%TEMP%\claude\<encodedDir>\<id>\` to `<16 hex>\<id>\`, and from [2.1.335](#21335) to `s\<12 digits>\` ([Transcripts](AI_TRANSCRIPTS.md#the-temp-folder-tempclaude)). `routes/files.ts` composes only the first: on `705f2bc0` (2.1.352) the endpoint answered `exists: false` while its folder held files. The fix:
  - take the path from the transcript's last `environment.scratchpadDirectory`, checked to lie under `%TEMP%\claude`, as the other reads of transcript-named paths are;
  - where no such line exists, derive the two names (both measured: 84 of 86, 50 of 50).
  - It also ends a hard rule of [CLAUDE.md](../CLAUDE.md), that all three of Claude Code's folders are "addressed by the index's own `encodedDir`": the fix has to rewrite it.
- **[pending · idea]** **To decide: resume with the session's own flags.** "Improved the 'Resume this session with' hint shown at exit to repeat the flags you launched with". The embedded terminal and "Resume in terminal" start a bare `claude --resume <id>`. They could repeat what the transcript recorded, such as `--add-dir` for each of the `environment` attachment's `additionalWorkingDirectories` (69 sessions here have some).
- **[implement · idea]** "Changed subagents … on a different model … to use that model's saved effort". Part of [2.1.318](#21318)'s extension of 2.1.292.

## 2.1.316

55 bullets, 15 for other surfaces.

- **[implement · idea]** "Added `CLAUDE_CODE_SUBAGENT_EFFORT`". Part of [2.1.318](#21318)'s extension of 2.1.292: an agent's effort is never assumed to be its caller's.
- *Not applicable:* VS Code's `/btw` history (where it lives was not found).

## 2.1.314

119 bullets, 23 for other surfaces.

- **[implement · idea]** "Improved `/permissions` review tab, now called Recently blocked", and blocked calls no longer "reading as if they ran in a collapsed tool group". Part of [2.1.323](#21323)'s extension of 2.1.303: every call auto mode, a rule or a safety check refused, across all sessions, with its reason (`permissionDecision.decision: "reject"`, 55 here).
- **[tolerate · reads]** Idle compaction in VS Code and Desktop. A compaction prepared while idle carries `compactMetadata.precomputed`, which the parser does not read. The 3 here draw as automatic ones ([Compaction](AI_COST_AND_CONTEXT.md#compaction)).
- **[tolerate · reads]** The Bash diff "listing a whole file as changed" for CRLF files under git's line-ending conversion. Diffs written by 2.1.269–2.1.313 may inflate a Changed panel's counts, as written.
- *Not applicable:* `permissions.blockWritesOutsideWorkingDirectories` (part of [2.1.319](#21319)'s pending start option); Ctrl+R matching pasted text.

## 2.1.312

39 bullets, 13 for other surfaces.

- **[tolerate · runs]** Usage-limit messages now say "5-hour limit" instead of "session limit" — the auto-reload reads `resets_at` from the usage endpoint and matches no message text (`core/autoReload.ts`).
- **[implement · reads]** *(corpus)* **A Workflow run's agents, one level down.** The first workflow run on this machine (`cd2180fb`, a fixture made for the purpose) wrote its agents to `subagents/workflows/<runId>/`, where every reader of agent transcripts was blind — their cost was in no total, their rows in no ⑂ panel ([Subagents](AI_AGENTS_QUESTIONS_PLANS.md#workflow-agents)). The layout was read out of the 2.1.312 bundle first (`WORKFLOW_TRANSCRIPT_SUBDIR`), and `/usage` counts these as its `workflow` behaviour ([2.1.299](#21299)). **Landed in `4c73e87`**: one list of agent folders for every reader; the call is joined through the run id and the status read from the run's journal.
- **[tolerate · reads]** *(layout, version unknown)* `sessions/` now holds a `<pid>.<64 hex>.key` file of 115 bytes beside each `<pid>.json` — first noticed in this round, on the live sessions of 26–28 October; `core/live.ts` reads only `.json`.
- *Not applicable:* transcripts naming the effort level in force rather than one just picked; "waiting on you" detection; a first reply lost after a terminal resume; an invalid command name silencing `claude -p`; Remote Control idle status.

## 2.1.311

92 bullets, 16 for other surfaces.

- **[tolerate · reads]** "`claude -p` and SDK sessions saving transcript messages out of order or keeping messages that were taken back" — older composer transcripts may hold either; the parse walks `parentUuid`, never file order ([Transcripts](AI_TRANSCRIPTS.md#the-tree-rewinds-forks-and-replays)).
- **[tolerate · runs]** Model ids drop `[1m]` where it has no effect — prices are keyed by `message.model`, which never carried it, and the context pill counts tokens, never a share of a window.
- **[tolerate · reads]** `claude purge` deletes a project's local data — a vanished session is what the retention sweep already does to the index every day.
- *Not applicable:* `stream-json` escaping control characters (values unchanged once parsed); local-scope MCP servers in `~/.claude.json`; agent-teams task lists; `/teleport` of compacted cloud sessions; partial output of a timed-out shell command; `ultrathink` raising effort mid-turn; `claude daemon` wording; the retry watchdog.

## 2.1.310

26 bullets, 14 for other surfaces.

- **[tolerate · reads]** The cleanup deleted recent files such as pasted images when `cleanupPeriodDays` was very large — this machine runs 9999, so images pasted before this version may be gone from `paste-cache/` and `image-cache/`; the viewer draws images from the transcript's own base64, not from those folders.
- **[tolerate · reads]** *(corpus)* `attachment:thinking_drop` and `user.summarizedTurnPromptUuids` — `4a3654ae` and `8d285e93` open and draw. The three `thinking_drop`s here all sit on the first request after a compaction, which is never a re-cache, so the re-cache causes of [2.1.280](#21280) do not read them.

## 2.1.309

79 bullets, 20 for other surfaces.

- **[tolerate · reads]** Tool-output previews cut through an emoji, leaving lines `jq` refused — Node decodes the broken byte sequence as U+FFFD and `JSON.parse` accepts it.
- **[tolerate · reads]** `/rename` titles replaced by a generated one after a VS Code reload or a non-interactive `--resume` — the app takes `custom-title` first whatever comes after it ([Transcripts](AI_TRANSCRIPTS.md)).
- *Not applicable:* `/rewind` checkpoints covering subagents and shell commands; `sed -i` no longer previewed as an edit; empty "Untitled" VS Code sessions (stubs are already flagged `isEmpty`).

## 2.1.308

1 bullet; nothing reaches this app.

- **[tolerate · reads]** *(corpus)* `user.sandboxed` — always `false` here; `baf28c9d` opens and draws.

## 2.1.307

43 bullets, 8 for other surfaces.

- **[tolerate · reads]** Subagent transcripts recorded placeholder usage for streamed responses until this version — subagent token totals of older sessions can be off, and nothing in the transcript says by how much.
- *Not applicable:* `setModel()` waiting up to 15 s for the API; VS Code's "still open somewhere else" covering leftover processes.

## 2.1.306

2 bullets; nothing reaches this app.

## 2.1.305

38 bullets, 12 for other surfaces.

- *Not applicable:* the retry watchdog's usage-limit recheck; empty "(session)" entries left by Remote Control (stubs are flagged `isEmpty`).

## 2.1.304

76 bullets, 10 for other surfaces.

- **[not applicable · runs]** Resuming an inactive conversation on Pro or Max now warns that it will use a noticeable share of the 5-hour limit, offering to resume anyway or start a new conversation. In the embedded terminal that is the CLI's own prompt, answered there like in any terminal. Whether a composer (SDK) resume meets it was left to measure, and will not be: the composer is [retired](AI_RUNNING_CLAUDE.md#the-composer-is-retired).
- **[tolerate · reads]** `CLAUDE_CODE_TRANSCRIPT_LOCAL_GC` dropping messages on a full disk — the variable is opt-in and unset here; what it does is in [Transcripts](AI_TRANSCRIPTS.md#files-and-directories) (filed under [2.1.296](#21296)).
- **[tolerate · reads]** A new transcript line when a plugin skips a mod's hook — not in the corpus; a session holding a `system` subtype the app has never heard of (`agents_killed`, [2.1.268](#21268)) opens and draws.
- **[tolerate · reads]** Mods' `settings.read` hook can rewrite the effective `cleanupPeriodDays` — the retention panel reads `settings.json`, so a managed mod could make the sweep differ from what it shows. No mods here.
- **[tolerate · reads]** *(corpus)* `system.commandRun` — `a7d5b145` opens and draws.
- **[implement · idea]** **The tools called before a compaction.** Claude Code now lists them in its compaction summary; the compaction this app draws could say the same, from the calls in the segment it closes.
- *Not applicable:* the auto-mode classifier's context no longer stored with every request (smaller files); large shell output copied into `tool-results/`; SDK messages waiting behind a context check.

## 2.1.303

1 bullet; nothing in the changelog reaches this app. **The corpus resumes here** after a gap from 2.1.283, so everything below was first written by some version between 2.1.283 and 2.1.303, not necessarily this one.

- **[tolerate · reads]** *(corpus)* `assistant.requestedModel`, `requestRef`, `thinkingDisplay`, `thinkingDurationMs`; `user.permissionDecision`, `turnPosition`, `serverClassifierContext`; `attachment.renderedRole`, `renderedBesideToolResult`; `usage.fallback_credit`; `queue-operation.commandUuid`, `deliveryId`; `user.joinedNotice*`, `queueSkipSlashCommands`, `queueTranscriptOnly`, `toolEndsTurn` — `1387f52e` and `eb137b52` open and draw.
- **[implement · reads]** *(corpus)* **Session files writing 5-minute caches.** 2,135 messages of 27 sessions, written by 2.1.303–2.1.309 between 19 and 24 October, report their cache writes as `ephemeral_5m` while the request asked for 1h — and the caches still lasted the hour ([Tokens and cost](AI_COST_AND_CONTEXT.md#the-cache-write-ttl-and-why-it-is-read-per-line)). The session totals priced every write at 1h, so on those 27 they no longer added up to the pills: $41 over all of them. **Landed in `50220fc`**: every aggregate keeps the TTL split, and all 654 sessions reconcile to zero.
- **[implement · idea]** **How each tool call was approved — or refused.** `permissionDecision` on the line that carries a tool's result: `decision` (`accept` / `reject`), `source` (`config`, or `user_temporary` when a person granted it, with a `grantScope`), and `reasonType` (`classifier`, `mode`, `rule` with its `ruleSource`, `safetyCheck`, `other`). Measured: 5,289 lines here, 13 of them refusals. A mark on each call, and a way to see what the classifier let through on its own: the composer runs in auto mode, and so does this machine.
- **[implement · idea]** **How long Claude thought.** `thinkingDurationMs` on assistant lines (with `thinkingDisplay`, `updates` or `omitted`) — "thought for 12 s" beside the thinking block.
- **[implement · idea]** **The share of the context window, where it can be known.** `requestedModel` keeps the `[1m]` the model was asked with (`claude-opus-5[1m]`) where `message.model` never did — but since [2.1.311](#21311) the suffix is dropped for models that have 1M anyway (Opus 5.5), so a window per model is still needed, and a percentage must never be shown where neither says it. Reverses a rule in [Tokens and context](AI_COST_AND_CONTEXT.md), which this would have to rewrite.
- The API request lines first appear here too; they are filed under [2.1.300](#21300), which introduced them.

## 2.1.302

63 bullets, 26 for other surfaces.

- **[tolerate · reads]** Fork subagents (`subagent_type: "fork"`) on by default in the SDK, so the composer may start them — the drawer draws a fork's own transcript, checked on `15a86025` ([Subagents](AI_AGENTS_QUESTIONS_PLANS.md#subagents)).
- **[tolerate · runs]** SDK sessions with no permission mode start in `default` on third-party providers or with telemetry off — the composer always passes `permissionMode`.
- *Not applicable:* the `/config` row for idle compaction ([2.1.299](#21299)); subagents' own Agent calls running in the foreground by default.

## 2.1.301

51 bullets, 6 for other surfaces.

- **[tolerate · reads]** Switching to a model with a smaller window now compacts first, with the previous model — that compaction bills on the old model, and cost already follows `message.model` line by line.
- *Not applicable:* the retry watchdog's maximum wait; sign-outs after a short command; a tool call cut off mid-turn no longer reported as rejected; the compaction row saying where earlier messages are saved; the `[killed]` line in background PowerShell output files.

## 2.1.300

88 bullets, 18 for other surfaces.

- **[implement · reads]** **"Local session transcripts also record each API request's system prompt, tools and parameters."** Three new line types, first written here by 2.1.303 ([Transcripts](AI_TRANSCRIPTS.md)). The viewer, the summarizer and the enricher check `type` and pass them over; **the deep scan does not**. In a main transcript it reads every `tool_use` and `tool_result` block it meets, blobs included: `1387f52e` answers "OrchardCore.DistribWebAPI_*" with 2 matches, and the second one has no uuid and quotes a command the conversation never showed. In a subagent transcript it reads every text block, so the blobs' copies of the subagent's prompt are indexed beside the real one: in `60e0dcc4`, a sentence from the subagents' instructions matches 9 times, 8 of them `agent` rows. **Landed in `a586346`**: the deep scan reads `user` and `assistant` lines only ([Search](AI_SEARCH.md#two-corpora-and-the-split-is-the-whole-design)).
- **[implement · idea]** **Show the exact request Claude received.** The same lines hold, per request, the system prompt and the tools offered (`api-request-shape`), the model, betas, `max_tokens`, thinking mode, context management and effort (`params`), and what was sent. A "what did Claude see on this turn" panel, read lazily. They also make the context's split between system prompt, tools and conversation estimable — in characters, not tokens — which [Tokens and context](AI_COST_AND_CONTEXT.md) says only a `/context` snapshot could give. Only for sessions written since 2.1.300. **Landed** with the `request-view` branch (`084a83b` the rebuild, `0461459` the panel and the column): every request is rebuilt exactly, because a message missing from the blobs is a run of the transcript under the CLI's own hash ([Transcripts](AI_TRANSCRIPTS.md)), and opened from a `Requests` panel or from a reply's context pill ([The viewer](AI_VIEWER.md#the-request-a-reply-answered)). A subagent's requests are left for later.
- **[implement · reads]** VS Code fixed "still open somewhere else" after a reboot handed the old pid to another program. This app had the same trap: `pidAlive()` (`core/live.ts`) trusts `process.kill(pid, 0)`, so a pid file left by a crash showed its session live, and the guard refused it, for as long as the reused pid lived. **Measured:** the CLI does not sweep such files. 2.1.312 compares the record's `procStart` — the process creation time as a FILETIME, equal to WMI's to the microsecond — with the live process's own and skips a mismatch (`"recycled"`), but leaves the file on disk. **Landed in `e88af83`**: the app makes the same comparison ([Transcripts](AI_TRANSCRIPTS.md#live-sessions-and-streaming)).
- **[tolerate · reads]** A crash-cut last line swallowing the first entry written after a resume — older files may hold one merged line that does not parse, and the parse skips it.
- *Not applicable:* U+2028 and U+2029 breaking `/branch` and `claude purge` (the app's version of it is under [2.1.296](#21296)); a mod hot-reload note recorded as typed (no mods); `gitBranch` reading `.invalid` in reftable repositories; `claude daemon stop`; Remote Control status; background commands force-killed on exit; VS Code worktree resume.

## 2.1.299

190 bullets, 18 for other surfaces.

- **[tolerate · runs]** Idle compaction: a conversation over 200K tokens left idle about 54 minutes compacts itself before its cache expires. It is OFF on this machine (`"idleCompaction": false` in `settings.json`). Were it on, an embedded terminal — which has no timeout — would spend tokens on its own an hour after its user walked away.
- **[tolerate · runs]** `utilization` can exceed 100 — the usage widget caps the bar at 100% and prints the real number.
- **[tolerate · reads]** `document` blocks in a message sent while Claude is working — none in the corpus yet; the parser draws text and image blocks and passes over the rest.
- **[implement · idea]** **What made a session expensive.** "`/usage` warnings for max effort, workflows, always-on context and large tool results" — the same four are readable from a transcript (effort per line, workflow agents, the context every request re-sends, tool results by size), so a session's cost could come with the reasons for it rather than only the total. A user priority. **Landed** with the `cost-drivers` branch (`cf83672` the requests, `7e64588` the token panel, `6f0fb2a` the Stats page), with `/usage`'s own rules read out of the 2.1.312 bundle — reasons that overlap, two of them estimates, the parser and the enricher feeding one tracker ([Tokens and cost](AI_COST_AND_CONTEXT.md#what-made-a-session-expensive)). Finding workflows on the way turned up a layout nothing read ([2.1.312](#21312)), fixed on its own.
- *Not applicable:* the plan-mode note about bypass permissions; mods' `queue` door; SDK auto mode after a model switch; queued `stream-json` prompts merged without a newline; `verbatimPrompts` with `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`; background subagents reporting twice; orphaned PowerShell processes from the CLI's own liveness check; PDF bytes no longer kept in transcripts; richer background-agent notifications.

## 2.1.296

79 bullets, 17 for other surfaces.

- **[implement · reads]** Claude Code fixed messages holding U+2028 or U+2029 being dropped by its own transcript code. **This app has the same bug**: `streamLines()` (`core/jsonl.ts`) splits with Node's `readline`, which also breaks lines at both characters, so the parser, the enricher and the deep scan all lose such a line without a word. Reproduced on `60e0dcc4`: line 726, an assistant turn whose command holds one, is absent from the parse (uuid `8e1f77a1…`), while its neighbours are there. **Landed in `1edfabd`**: `streamLines()` splits on `\n` itself. The six lines of `60e0dcc4` (five calls and a result) now draw, and 931 of the corpus's 933 transcripts read exactly as before. The rule is in [Transcripts](AI_TRANSCRIPTS.md#files-and-directories).
- **[tolerate · reads]** `CLAUDE_CODE_TRANSCRIPT_LOCAL_GC` trims a transcript in place — opt-in, non-interactive sessions only, unset here; written down in [Transcripts](AI_TRANSCRIPTS.md#files-and-directories) because the docs used to say nothing is ever rewritten.
- **[tolerate · reads]** Sonnet 5.5 cache reads priced at $0.10 per million — the price table saved in the release already says 0.1; the defaults are under [2.1.284](#21284).
- *Not applicable:* `autoCompactWindow` for subagents (a subagent is parsed by the same parser, compactions included); Read's `allow_large`; the wording given to resumed subagents about interrupted calls; interrupts during a submit hook; `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`; Windows MCP shutdown; link hover in fullscreen; auto mode's "Not run" rows.

## 2.1.295

143 bullets, 15 for other surfaces.

- **[implement · idea]** **The embedded terminal's state from OSC 7501.** Program Status Protocol tells the terminal whether Claude is working, waiting on you or done, in the stream itself — so the embedded terminal can know the moment it changes, from the bytes it already relays, where `sessions/<pid>.json` is read off disk afterwards.
- *Not applicable:* the retry watchdog's 429/529 limit; `/tui` restarts; `claude agents` restarting sessions (background sessions register in `sessions/` like any other, so the guard sees them); `disableAutoMode`; `rate_limit_event` wording; MCP output files getting real extensions; Bash's `command_description`, Grep's `-l`/`-c`/`-r` (none in the corpus, and tool inputs are drawn generically); `FORCE_COLOR` in background sessions; repeated SessionStart context; mods rewriting prompts; `~/.claude/seed-admin`; the leaf a resume continues after `/rewind`; MCP tool names in waiting status.

## 2.1.294

2 bullets; nothing reaches this app.

## 2.1.293

56 bullets, 8 for other surfaces.

- **[implement · reads]** Claude Haiku 5.5 (`claude-haiku-5-5`): "$0.10/$0.50 per Mtok ($0.50/$2.50 for prompts over 100K)" — part of [2.1.284](#21284).
- *Not applicable:* daemon subcommands signing out; the footer's agent count; `claude plugin test` with `session.append`.

## 2.1.292

92 bullets, 15 for other surfaces.

- **[tolerate · reads]** The Agent tool's `effort`, Grep's `file_path` for `path`, stray parameters to Write, WebFetch and Read — none in the corpus; unknown input fields are drawn as they are.
- **[tolerate · runs]** Plan mode restored when resuming from the picker or `/resume` — see [2.1.290](#21290).
- **[implement · idea]** **Each subagent's effort in the ⑂ panel.** The Agent tool takes an `effort`, so a subagent can run at another level than its parent; the row and the drawer could say which.
- *Not applicable:* the "instruction file not loaded" line; escaped `<system-reminder>` in hook output; `-p` and SDK runs waiting for background commands after the result (the composer's process outlives the turn by design); repeated limit alerts; `https://` links in limit messages.

## 2.1.291

2 bullets.

- **[tolerate · reads]** 2.1.288–2.1.290 could lose a session's last messages when quitting — nothing to recover, and nothing on this machine was written by those versions.

## 2.1.290

190 bullets, 26 for other surfaces.

- **[tolerate · runs]** Plan mode restored on `--resume <id>` and `--continue` — the embedded terminal starts with `--resume`, so a session left in plan mode reopens in it, as in any terminal; the composer passes its own mode, and its picker already opens on the mode the transcript left.
- **[tolerate · reads]** The `plansDirectory` setting can put plans outside `~/.claude/plans/`, which is the only place the plans panel reads — not set here.
- **[tolerate · reads]** Advisor `serverToolUses`, a teammate's `agent_id`, WebFetch's `offset`, scheduled tasks kept across compaction — no advisor call has ever run here (every `usage.iterations` entry is a `message`), and new input fields are drawn as they are.
- **[implement · idea]** **Background sessions, told apart.** Sessions run by the background service (`claude agents`, `claude --bg`, `claude attach <name>` and `claude logs <name>` from here on) carry `sessionKind: "bg"` on their lines ([Transcripts](AI_TRANSCRIPTS.md)). The list and the badges could say so — and what the app offers for one differs, since the CLI that holds it is the service's, not a terminal's.
- *Not applicable:* background sessions reopening after a restart; `--include-partial-messages`.

## 2.1.289

27 bullets; nothing reaches this app.

## 2.1.288

89 bullets, 7 for other surfaces.

- **[tolerate · reads]** "Resume occasionally loading a transcript cut short when the same session rewrote the file during the load" — the transcript GC, under [2.1.296](#21296).
- *Not applicable:* partial responses continued after a timeout; all-zero usage (only `<synthetic>` lines carry it here, 85 of them); a resumed session not saving its last response; thinking dropped on resume; auto mode compacting for its classifier; `claude purge` renamed; `/autocompact` per model; VS Code archiving; Windows keyboard after a self-restart; the background-command time limit.

## 2.1.287

106 bullets, 19 for other surfaces.

- **[implement · idea]** **A claude-history mod for Claude Code itself.** "Claude Mods: plugins may now modify deeper behavior" — and later versions give mods `prompt.autocomplete` (rows of their own in the prompt's autocomplete), `$.ui.notify`, `$.ui.view` and commands. A mod could bring this app into the CLI: open the current session here, search the whole history from the prompt, autocomplete from prompts written in any project. **What makes it more than a convenience is where it runs: inside the live CLI**, which this app only ever sees from outside, through files. From there it could record what no file holds — the transitions the bell has to keep in memory because "nothing on disk records one", the context window in force, the effort and mode actually applied — and act inside a session this app does not own, a terminal's, without being a second writer, since it IS the writer's own process (`$.ui.selection()`, for one, hands a mod the transcript row the user selected: a star taken from the terminal). The mod hooks named in this register so far: `turn.step`, `tool.check`, `session.append`, `agent.spawn`, `prompt.submit`, `prompt.change`, `prompt.autocomplete`, `skill.prompt`, `settings.read`. The user wants it built last, after everything else under Open decisions. A different kind of deliverable — a plugin, not a page — so it is a plan of its own, and that plan starts by reading the mod API itself, not this list. It also meets two rules head-on: a mod would talk to this app from outside its own pages, which every state-changing request is refused for today, and it would run inside every Claude Code session on the machine.
- *Not applicable:* "You should know" (a built-in mod, off); a folder's CLAUDE.md attached twice; JSON paging wording; the hooks count in `stop_hook_summary`; skill names typed mid-message; smaller files for large MCP results; `claude agents` replies arriving as queued messages (the same channel hand-backs use, [2.1.271](#21271)); tool heartbeats in SDK streams; repeated model fallbacks; reopening a session whose worktree was removed; a fullscreen crash while scrolling; auth error text; `context: fork` skills streaming; piped stdin on Windows (the elevated host runs the CLI in a pseudo-console); right-click paste on release; VS Code's "still open somewhere else".

## 2.1.286

88 bullets, 21 for other surfaces.

- *Not applicable:* turns lost after a crash in a batch of parallel calls; tool results that are objects, numbers or booleans (none in the corpus); a message typed into a subagent showing twice; hand-back messages naming a task id ([2.1.271](#21271)); background jobs shown done while waiting; the retry limit; trust records differing in letter case; the 1M→200K fallback notice.

## 2.1.285

136 bullets, 24 for other surfaces.

- **[implement · reads]** A subagent's run now ends as soon as it hands its report back — landed with [2.1.271](#21271), in `c363d8a`.
- **[tolerate · runs]** `claude --resume` on a session running in the background now attaches to it instead of refusing — the embedded terminal never gets that far: it refuses a session any live CLI of someone else's holds in `sessions/` (`core/sessionTerminal.ts`), and a background session is a CLI that registers there (the CLI's own agents view is built from that folder, [2.1.293](#21293)).
- **[tolerate · runs]** `-p` and the Python SDK starting in auto mode with no permission mode — the composer always passes one.
- **[implement · idea]** **Open a session in Claude Desktop.** `claude --desktop --resume <id>` opens the desktop app on a session — a third way out beside the embedded terminal and "resume in terminal", and local-only for the same reason the second one is.
- *Not applicable:* `modelUsage` under the wrong model after a refusal fallback (cost follows each line's `message.model`); malformed compaction markers and loop wakeups; background shells stopped at a time limit; VS Code queued messages and renames; `setModel` keeping the old output limit; background subagents' permission requests; forks keeping plan mode; Remote Control messages delivered on the next resume; stale plans handed to `canUseTool`; the login-refresh lock; `--max-turns` and `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`.

## 2.1.284

100 bullets, 28 for other surfaces.

- **[implement · reads]** **New models the default price table does not know.** Opus 5.5 ([2.1.280](#21280), $4/$20, cache reads $0.20), Sonnet 5.5 (here, $2/$10, cache reads $0.20 then $0.10 from [2.1.296](#21296)) and Haiku 5.5 ([2.1.293](#21293)) are missing from `DEFAULT_PRICES` (`shared/src/prices.ts`), so a fresh install, or a reset to defaults, prices them as unknown. The release on this machine fetched them and has all three. Haiku 5.5 also has a **long-prompt rate** ($0.50/$2.50 over 100K tokens, five times the base), and the table holds one rate per model. The row the release saved IS the long-prompt one, so every ordinary Haiku 5.5 message here is priced at five times its cost (48 lines so far). **Landed in `ea57415`**, with the tier settled as one rate per model: the defaults carry the three rows at their base rates, and the scraper — which was what saved the long-prompt row, letting it overwrite the base one of the same model — now skips rows priced for prompts over N tokens. Learning the tier would split every by-model aggregate by prompt size, and no Haiku 5.5 prompt here comes near 100K ([Tokens and cost](AI_COST_AND_CONTEXT.md#pricing)). The same pass found two things the changelog does not say: Fable 5.1 and Mythos 5.1 were missing from the defaults too (2,184 Fable 5.1 messages here), and Sonnet 5's $2/$10 is now its standard price. **A table saved before this keeps its wrong Haiku 5.5 row** — the release's included — until it is fetched again by a build carrying the fix, or edited by hand.
- **[tolerate · runs]** Interactive sessions start in auto mode when no permission mode is configured — the embedded terminal behaves like any terminal, and this machine already sets `permissions.defaultMode: "auto"`.
- **[tolerate · runs]** The CLI now backs off the usage endpoint after a 429 — fewer 429s shared with the widget, which reads the same account.
- *Not applicable:* a second compaction when the first was not enough; usage-limit message wording; Ultracode as its own toggle; malformed images in SDK messages; "Continue automatically at usage limit" (the auto-reload starts the 5-hour window, it does not resume cut turns); VS Code restored tabs.

## 2.1.283

94 bullets, 16 for other surfaces.

- *Not applicable:* MCP images also saved to a file; VS Code reloads splitting turns or showing rewound ones; SDK sessions losing deferred calls; fast keys against stale state; auto mode by default on third-party providers ([2.1.284](#21284)); the weekly Fable limit with telemetry off.

## 2.1.282

86 bullets, 19 for other surfaces.

- **[tolerate · reads]** `redacted_thinking` blocks — none in the corpus; the parser passes over block types it does not draw.
- **[tolerate · reads]** *(corpus)* `attachment:credential_org` — `20bb93a3` opens and draws.
- *Not applicable:* shell output files left in temp on a full disk; the Fable usage-credits prompt; the login-refresh lock; bracketed paste reset mid-session; the send-now hint; EBADF on resume (this app reads with shared access and never locks a transcript).

## 2.1.281

177 bullets, 24 for other surfaces.

- **[tolerate · reads]** An assistant `message.content` that is a plain string — 0 such lines in the corpus. The parser draws assistant content from an array, so one would show as an empty answer rather than break anything; worth revisiting if a corpus run ever counts one.
- **[tolerate · reads]** A manual resume no longer adds a hidden "Continue" message — the old ones are `isMeta` and already hidden.
- *Not applicable:* loop wakeups refired every second; IDE selections on queued messages; empty local copies of web sessions (flagged `isEmpty`); a crash during a retry; SDK sessions whose folder was deleted; the `claude.exe` backup race; send-now moving tools to the background.

## 2.1.280

114 bullets, 28 for other surfaces.

- **[implement · reads]** Claude Opus 5.5 (`claude-opus-5-5`), the new default Opus — prices under [2.1.284](#21284). Context needs nothing: the pill counts tokens, never a share of a window.
- **[tolerate · reads]** Write inputs named `path`, `file_text` or `file_content` — none in the corpus.
- **[tolerate · reads]** Hand-back messages carry a provenance preamble the CLI hides — it is part of the `<agent-message>` text, under [2.1.271](#21271).
- **[implement · idea]** **Name more causes of re-cached context.** "`/cost` cache-miss causes name thinking mode and thinking display changes" — the app's own explanation of re-cached context (`recacheOf`, [Tokens and context](AI_COST_AND_CONTEXT.md)) could too: the request's `thinking` is in `api-request` `params` ([2.1.300](#21300)), `thinkingDisplay` on assistant lines ([2.1.303](#21303)), and a `thinking_drop` attachment marks thinking blocks dropped from a request ([2.1.310](#21310)). **Landed** with the `cost-drivers` branch (`d9cf884`): where both requests are recorded, a re-cache lists what changed in the request — a new chain, rewritten history, the system prompt, the tools, effort, thinking and its display, betas, cache breakpoints — and gains two causes, `request-changed` and `server-side`; the changes stay facts beside the cause, never above the TTL, because 97 of 101 shape changes here cost the cache nothing. No event on this corpus needed a new cause yet ([Tokens and cost](AI_COST_AND_CONTEXT.md#re-cached-context--the-most-expensive-thing-in-the-corpus)).
- *Not applicable:* auto mode stopping after ten denials; prompt repaint on Windows; cache misses after a host model switch; malformed MCP and memory notices; fullscreen interface errors; preferences moving from `~/.claude.json` to `settings.json` (`cleanupPeriodDays` was already there); resumes starting a turn by themselves; lost messages to background subagents; reports lost to a compaction; junctions under `~/.claude`; Opus as the Pro default; per-model effort; launch-default effort no longer held; VS Code paste markers.

## 2.1.278

2 bullets; nothing in the changelog reaches this app.

- **[tolerate · reads]** *(corpus)* `assistant.apiErrorCode`, `assistant.serverClassifierRequest`, `system.source` (`request_retry`) — `23c29b42`, `ee912dc9` and `a23de95b` open and draw.

## 2.1.277

87 bullets, 17 for other surfaces.

- **[tolerate · reads]** TaskOutput removed: background output is read with `Read` of the `.output` file — the background-task join already finds the id in a `Read` of that file (`web/src/lib/toolCalls.ts`).
- **[tolerate · reads]** Subagent results now arrive under a "subagent output" header, indented — the drawer takes the report from the notification, not from the call's own result; no synchronous result of that shape is in the corpus yet.
- **[tolerate · reads]** No more `ai-title` for plain `claude -p` runs outside an SDK — the composer is an SDK session, and the title falls back to the last prompt anyway.
- *Not applicable:* `-p` and SDK hangs now ending with exit code 1; empty text blocks; logouts beside older builds; crashes on color codes, at the first spinner and in rendering; an out-of-memory stop on Windows; SessionStart output in the first message; Remote Control placeholders in `~/.claude.json`; malformed stop-hook summaries; headless totals saved at exit; invisible characters stripped from prompts; VS Code archiving.

## 2.1.276

1 bullet; nothing in the changelog reaches this app.

- **[tolerate · reads]** *(corpus)* the `ReadNotifications` tool and `user.turnOrigin` (`human`, `task_notification`, `sdk`, `peer`) — `2500b6bb` opens and draws. `turnOrigin` agrees with `origin.kind` on every line that has both; who wrote a line is still decided by `origin.kind` ([Transcripts](AI_TRANSCRIPTS.md#who-wrote-a-user-line)).
- **[implement · idea]** **Messages between sessions, drawn as such.** A line with `turnOrigin: "peer"` (and `origin.kind: "peer"`) is a message another Claude session sent this one; a queued `<agent-message from="…">` is one from an agent ([2.1.271](#21271)). Both could be drawn as coming from that sender, with a way to the sending session — teammates, `SendMessage` and the agents view all speak through this channel. Every `peer` line in the corpus so far is an agent's hand-back (14 of 14, `origin.handback: true`), and those are drawn since [2.1.271](#21271) landed — so what is left here is a peer message that is not one, of which there is none yet to build against.

## 2.1.275

95 bullets, 39 for other surfaces.

- **[tolerate · runs]** Usage reads shared between processes on one machine — nothing is left on disk for the widget to reuse (nothing under `~/.claude` holds it), but the account's rate limit sees fewer calls.
- **[tolerate · reads]** *(corpus)* `assistant.advisorModel` on every assistant line since — the advisor is configured; it has never run a call here. `scripts/corpus-shapes.mjs` dates `iteration:<type>` so the first one shows up ([2.1.273](#21273)).
- *Not applicable:* the send-now key; `--forward-subagent-text`; superseded questions; malformed task reminders, messages and content blocks (the parse is defensive); `/rewind` in forks; a fullscreen crash; thinking lost on resume; pasted images saved as files; slow terminals; VS Code's empty `CLAUDE_CONFIG_DIR`, reopen times and renames.

## 2.1.274

108 bullets, 40 for other surfaces.

- *Not applicable:* corrupted transcripts healing themselves; `/goal` lost on resume; AskUserQuestion preview notes; background tasks reported on resume; batched background completions in SDK sessions; subagent messages in the Desktop transcript; Monitor notifications merged; VS Code settings writes.

## 2.1.273

64 bullets, 24 for other surfaces.

- **[tolerate · reads]** The CLI's context meter counted advisor-tool turns at about twice their size — the app takes context from each line's usage, and no advisor call has run here to check it against. `iteration:<type>` in the corpus survey is the tripwire.
- **[tolerate · reads]** *(corpus)* `session_id` on `system` lines too — the same run id the other lines carry ([Transcripts](AI_TRANSCRIPTS.md#session_id-is-a-run-not-an-ancestor)); `dbf83102` opens and draws.
- *Not applicable:* forking a Remote Control session from the Claude app; agents reported failed when the last reply lacked usage; SDK streams after moving a subagent to the background; sign-in scopes.

## 2.1.272

1 bullet; nothing in the changelog reaches this app. The first `SubagentHandback` call in the corpus is from this version ([2.1.271](#21271)).

## 2.1.271

96 bullets, 24 for other surfaces.

- **[implement · reads]** **"In auto mode a subagent reports back to its caller through a dedicated hand-back call."** The notification's `<result>` then only points at the report, and the report itself arrives as a `queued_command` attachment opening `<agent-message from="<agentId>">` ([Subagents](AI_AGENTS_QUESTIONS_PLANS.md#subagents)). The app reads neither: the ⑂ drawer shows the pointer as the agent's report, and the report is drawn nowhere. All four agents of `60e0dcc4` are like that; `db4fe0c0` has more. **Landed in `c363d8a`**: a hand-back is drawn where it landed as a notice of its agent's carrying the report, and the pointer is dropped. The fix found that the message comes in both envelopes a notification uses — 6 queued, 8 as `isMeta` `user` lines that wake an idle session — and that `origin.handback: true` is what marks it; 14 agents over 7 sessions now show their report byte for byte ([Subagents](AI_AGENTS_QUESTIONS_PLANS.md#subagents)).
- *Not applicable:* `allowed_domains` on shell calls (none in the corpus); `SendMessage` delivery notices; `[1m]` lost on resume (no window is read); synced skills in the cleanup; capability replies at exit; dynamic workflows waiting out a limit; Monitor deadlines; VS Code on mapped drives; 260-character PowerShell paths.

## 2.1.270

1 bullet; nothing reaches this app.

## 2.1.269

98 bullets, 39 for other surfaces.

- **[tolerate · reads]** Headless and remote sessions stay busy while background agents run, and SDK sessions now report a status — the live badge says working while agents work, which is the truth; the guard already excludes the composer's own pids ([Running Claude](AI_RUNNING_CLAUDE.md)).
- **[implement · idea]** **The diff of what a Bash command changed.** With `bashEditDiffEnabled` on, the Bash tool's result carries a diff of the files the command changed. The first round filed it as off here, which was wrong: with nothing written, Claude Code turns it on in auto mode for an account in its experiment, and 1,055 Bash results in 48 transcripts carried one from the day this version shipped ([Transcripts](AI_TRANSCRIPTS.md#what-a-call-changed)). The same pass found that no Edit or Write diff was drawn either, though 7,556 Edit results carry `structuredPatch`. **Landed** with the `tool-diffs` branch (`5ddd76c` the parser, `aa73a39` the badge and the diff under the call, `be85305` the Changed panel, `7975e99` the group in Settings → Claude): one renderer for both kinds, Bash commands in the Changed panel, and a group that is amber while the setting is left to the mode and the experiment ([The viewer](AI_VIEWER.md#what-a-call-changed)).
- *Not applicable:* keyboard fixes for other terminals; capability replies at startup; blank rows after a resize; replies lost by resumed headless sessions; escape codes in background-task records; synchronized-output detection; `permission_denials`; "Prompt is too long" in SDK sessions; `/goal` retries; `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`'s age limit; stray characters over slow links; background PowerShell on exit; the kitty keyboard query; VS Code renames.

## 2.1.268

96 bullets, 32 for other surfaces.

- **[tolerate · reads]** The task tools (TaskCreate…, TodoWrite) only offered on older models — new sessions stop containing them; old ones still draw.
- **[tolerate · reads]** *(corpus)* `system:agents_killed`, `assistant.isAbortedMidStream`, `user.queuePriority` — `5a0f519f` opens and draws.
- *Not applicable:* `configDirectory` in `claude auth status --json`; a busy loop in idle sessions; `excludeDynamicSections`; fork names in `/resume`; VS Code renames with a SessionStart hook.

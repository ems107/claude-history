# Claude Code transcripts — the on-disk format

**Load this when:** you touch anything that reads `~/.claude` (`scanner`, `summarizer`, `parser`, `enricher`, `deepSearch`, `jsonl`), or when a session renders wrong, counts wrong or goes missing.

`~/.claude` is an undocumented internal format. Every rule here was verified empirically against the corpus on this machine and the code MUST follow it; where a rule depends on a Claude Code build, the build is named. Session ids are cited as the evidence a rule was measured on — several of those transcripts have since been swept off disk, so see [AI_TESTING.md](AI_TESTING.md#fixtures) before using one as a fixture.

Related: token and cost fields are in [AI_COST_AND_CONTEXT.md](AI_COST_AND_CONTEXT.md); subagents, questions and plans in [AI_AGENTS_QUESTIONS_PLANS.md](AI_AGENTS_QUESTIONS_PLANS.md); how all of it is drawn in [AI_VIEWER.md](AI_VIEWER.md).

## Invariants

- **Never write, create or lock anything inside `~/.claude`.**
- **Encoded directory names are lossy — never decode one.** The project path comes from `cwd`.
- **The FIRST `cwd` of a session is its project**, not the last.
- **`origin.kind` decides who wrote a `user` line.** Not the content type, not `promptSource`.
- **A `thinking` block labelled `narration` is prose that was PRINTED**, and only its signature says so. Never hidden with thinking.
- **`[Request interrupted by user]` is the user pressing stop, not a message** — and the text is the only thing that says so.
- **A uuid seen twice is a replay of the first** — every full parse must drop it.
- **The file is a TREE.** Walk `parentUuid` from the last line; bridge compactions with `logicalParentUuid`; resolve an edge to the LAST occurrence of the parent.
- **Take the LAST occurrence of any sidecar** (they are re-appended per turn) and dedupe.
- **Wrap every `JSON.parse` of a transcript line in try/catch**: lines can be corrupt or half-written, and active files grow while being read.
- **A background task has five ends, and only one of them is a notification** — a `TaskStop`, a monitor's timeout, the CLI exiting and a plain `idle` write nothing that names the task.
- **`status` in `sessions/<pid>.json` has exactly four values**, and `waiting` means a dialog is on screen — with `waitingFor` naming it. A stop is a transition, which nothing on disk records.
- **Nothing here is permanent** — Claude Code sweeps its own history on `cleanupPeriodDays`.

## Files and directories

Paths are relative to the data root (`~/.claude` unless `--data-root` / `CLAUDE_CONFIG_DIR` says otherwise).

| Path | What it is |
| --- | --- |
| `projects/<encoded-dir>/<sessionUuid>.jsonl` | The transcript: one JSON object per line. Lines reach ~27 KB, files several MB. |
| `projects/<encoded-dir>/<sessionUuid>/subagents/` | `agent-<17hex>.jsonl` + `.meta.json`, and a Workflow run's agents one level down in `workflows/<runId>/` — see [AI_AGENTS_QUESTIONS_PLANS.md](AI_AGENTS_QUESTIONS_PLANS.md#workflow-agents). |
| `projects/<encoded-dir>/<sessionUuid>/tool-results/*.txt` | Offloaded tool output (same doc). |
| `history.jsonl` | Every prompt ever typed: `display`, epoch-**ms** `timestamp`, the real `project` path, `sessionId`. |
| `sessions/<pid>.json` | Sessions running right now: `sessionId`, `cwd`, `status` (idle/busy), `pid`. |
| `plans/<slug>.md` | The working copy of a plan (overwritten — see the plan-mode rules). |
| `settings.json` | Machine-wide settings, including `cleanupPeriodDays`. Read-only to us. |

**Encoded dir names are lossy and MUST NOT be decoded**: `\ / . _ :` all collapse to `-`, while drive-letter case is preserved, so one real project can split across two dirs differing only in case. The real path comes from the `cwd` field of a message line (or `history.jsonl`'s `project`), and projects are grouped case-insensitively.

### The temp folder (`%TEMP%\claude`)

**Each session's scratchpad and background-task output live outside `~/.claude`, in `%TEMP%\claude`, and since CLI 2.1.317 that folder is no longer named after the project.** On Windows the CLI shortened the path so that repositories cloned into a scratchpad stop hitting the 260-character limit ("the session scratchpad … growing with your project's path length", 2.1.317), and then shortened it again. Measured on the `environment` attachments that announce it, one row per session:

| Written by | Scratchpad | Background-task output (`<taskId>.output`) |
| --- | --- | --- |
| ≤ 2.1.316 | `<encodedDir>\<sessionId>\scratchpad` | `<encodedDir>\<sessionId>\tasks\` |
| 2.1.317 – 2.1.334 | `<16 hex>\<sessionId>\scratchpad` | `<16 hex>\<sessionId>\tasks\` |
| 2.1.335 → | `s\<12 digits>\scratchpad` | still `<16 hex>\<sessionId>\tasks\` |

- **The transcript says which, where it says anything**: `attachment.environment` carries `scratchpadDirectory`, the absolute path of the run's own scratchpad. Not every session writes that attachment, so it cannot be the only source.
- **Both new names can be derived, and were checked against every announced one.** `<16 hex>` is the first 16 hex digits of the sha256 of the project's `encodedDir` in lower case (84 of 86). `<12 digits>` is the first 8 bytes of the sha256 of the session id, read as a big-endian integer, modulo 10¹² and zero-padded to 12 (50 of 50). The two misses are sessions whose folder belongs to the run they continue: `2979e99c`'s scratchpad is under `41e6e32d…`, the `requestSessionId` its own lines carry.
- **So `encodedDir` addresses the scratchpad only for sessions written before 2.1.317**, and the panel that composes it from the index ([the register's 2.1.317 entry](AI_CLAUDE_CODE_VERSIONS.md#21317)) finds nothing for any later one.
- Pasted images keep their source under the same `<16 hex>\<sessionId>\` folder (`[Image: source: …\claude\7234b534a8f2ed72\<session>\…]`).

**Use the FIRST `cwd` of a session** — the launch directory, which is what `/resume` groups by. `cwd` changes mid-session when the shell cd's around, so the last one may name a subdirectory.

**~80% of files start with a timestamp-less line.** Session start = the first timestamped line within the head ~10 lines; last activity = the last timestamped line within the tail ~40. File mtime is a reliable sort proxy.

**Head-10 + tail-40 lines yield every list-view column**: title, dates, branch, model, entrypoint, slug, previews, and an approximate message count from `system` subtype `turn_duration`.`messageCount`. A full parse is only needed for token totals, PR/ancestry badges, search text and the viewer.

`turn_duration.messageCount` counts **context entries** (tool results, streamed chunks…), not conversational messages — label it accordingly.

Many sessions are throwaway stubs (≤16 lines, only slash commands, no title): flagged `isEmpty` and hidden by default.

**A line ends at `\n` and nowhere else.** `JSON.stringify` leaves U+2028 and U+2029 raw inside strings, so a message holding one is written with the character in the line — and Node's `readline` breaks lines there too, leaving two halves that both fail to parse and a message that silently is not there. Claude Code fixed the same bug in its own reader (2.1.296, 2.1.300), and so did this app ([the versions register](AI_CLAUDE_CODE_VERSIONS.md#21296)): every reader splits on `\n` itself, `streamLines` included. Measured on `60e0dcc4`, whose lines 726–795 hold six (five calls and a result) that `readline` turned into 32 fragments.

**The file is append-only unless `CLAUDE_CODE_TRANSCRIPT_LOCAL_GC` is on.** That opt-in variable (normally set through managed settings) makes a NON-interactive session — `-p`, the SDK, so the composer too — trim its own transcript in place, and only when the trim frees at least 10% of it (2.1.296). Read out of the 2.1.312 bundle: it runs when the session is non-interactive, not remote, and the variable is exactly true. It is not set on this machine; if it ever is, a file can shrink under a reader.

## Line types

**Message lines** (`user` / `assistant` / `system` / `attachment`) carry `uuid`, `parentUuid`, `timestamp` (ISO-8601 UTC), `cwd`, `sessionId`, `version`, `gitBranch`, `slug`, `promptId` (groups a turn), `isMeta` (filter for previews), `entrypoint` (`cli` / `claude-desktop` / `claude-vscode`), `sessionKind` (`"bg"` = background session). Assistant lines add `message.model`, `message.usage` and `effort`.

`entrypoint` is per line, but resuming in another client creates a NEW session file, so files are uniform in practice (verified: no mixed files).

### `system` lines, by subtype

Seven exist in this corpus, and **only three ever carry `content`** — the rest keep their payload in fields of their own, so the parser's `if (!text) continue` drops them and nothing downstream has to know they were there.

| subtype | lines | What it is |
| --- | --- | --- |
| `turn_duration` | 364 | per-turn timing; dropped outright (its `messageCount` is read from the head/tail scan instead, and the viewer times a turn from the turn's own stamps — `turnSpan`, which agrees with `durationMs` within ms where no human wait sits inside the turn and is deliberately LONGER where one does: `durationMs` excludes time blocked on a permission or a question, wall time includes it. The line is also missing where a fallback would be needed anyway — interrupted turns get none, CLIs ≤ 2.1.202 write none at all) |
| `away_summary` | 147 | **the recap below** |
| `local_command` | 65 | the slash command that was typed, as `<command-name>` markup |
| `stop_hook_summary` | 40 | a Stop hook's report — in `hookInfos` / `hookErrors`, **no `content`** |
| `compact_boundary` | 4 | its own panel; the arithmetic is in `compactMetadata` ([AI_COST_AND_CONTEXT.md](AI_COST_AND_CONTEXT.md)) |
| `informational` | 2 | a notice Claude Code wrote to the transcript (auto mode explaining itself) |
| `api_error` | 1 | the error and its retry counters, **no `content`** |

**`away_summary` is the best paragraph a session contains about itself**, and the one thing here written to be read by a human who was not watching: *"Estamos añadiendo acceso remoto (LAN/WireGuard) a claude-history, ya implementado y probado salvo el botón «Open the port». Acabo de arreglarlo y reiniciar la preview…"*. 147 of them across 56 sessions, always in the tree (147/147 carry a `parentUuid`), never `isMeta`.

- **Claude Code calls it a recap, not an away summary.** The setting is `awaySummaryEnabled` and the line says `away_summary`, but its config offers to "disable recaps" and its own log tags the job `ccr_recap_generate` — so `recap` is the word the app shows (`web/src/lib/systemLines.ts`), and the identifier stays where identifiers belong.
- **There is NOT one per turn, and a gap means nothing.** Verified against the 2.1.234 bundle, which enumerates why it skips: at or near a rate limit, a draft in the input box, background work pending, a loop wakeup pending, a `StructuredOutput` recap already present, no cached params or params gone stale — and `ccr recap dropped: new turn already running`, i.e. it is generated after a turn ends and abandoned if the next one starts first. Never read the absence of a recap as "nothing happened".
- **It is written minutes AFTER the turn it summarises, and filed INSIDE that turn.** Its `parentUuid` is the line that CLOSED the turn — normally the `turn_duration` one — and the parser has no turn of its own to give it (`ensureTurn`), so a recap is usually the newest stamp its turn carries: 267 of the 268 here land more than 30 s after the line above them, p50 185 s, once 16.4 hr. That gap is the reader's absence and not the work, which is why the fold strip counts a recap and refuses to time it ([AI_VIEWER.md](AI_VIEWER.md)) — and why the row above can claim `turnSpan` agrees with `durationMs` at all.
- **It is the ONE `system` line a search can reach, and the one drawn in full** (`RECAP_ROLE` and `systemChars`, [AI_SEARCH.md](AI_SEARCH.md)). The 400-character cap the others live under is for markup — `local_command` reaches 2,456 — and a recap is prose; exempting it is what made its last sentence both visible and findable. Every other subtype stays invisible to the index and to the deep scan alike (the scan walks `message.content`, and a system line has none), so only the viewer's find bar sees those, and that remains a gap rather than a decision.

**Sidecar lines** mostly have NO timestamp: `last-prompt`, `mode`, `permission-mode`, `bridge-session`, `queue-operation`, `file-history-snapshot` (line ~2; its `snapshot.timestamp` ≈ session start), `file-history-delta`, `pr-link` (`prNumber` / `prUrl` / `prRepository`), plus the title lines below. Every type is re-appended per turn — always dedupe (`pr-link` by `prUrl`).

**Newer sidecars carry no `message`, so nothing that reads by role sees them** (first written here by the versions named, measured 2026-12-17):

- **`call-started`** (2.1.349): one per tool call, written when the call really starts: `toolUseId`, `name`, the whole `input`, `promptUuid`, `lastRowUuid` and a `timestamp`, but no `uuid`. Its stamp is p50 0.28 s, p90 7 s and at most 88 s after the `tool_use` line's (18 s on the one call a person approved), so a call's wall time splits into waiting for permission or its turn, and running. The CLI writes it so that a resume after a crash can tell Claude a call may already have run.
- **`api-request-route`** (2.1.319): `provider` and `credential`, `anthropic` / `login` on every one recorded here (4,553), `unrecorded` on the rest.
- **`isolation-latch`** (2.1.318): `side: "connectors"`, with `heldToConnectors: true` on the lines it covers.
- **`session-owner`** gained `via` (`login`, 2.1.319).

The lines that do carry a role gained fields as well. None of them changes who wrote a line, which is still `origin.kind` ([below](#who-wrote-a-user-line)):

- **On `user` lines**: `rowSource` (`recorded`, `harness` or `local`), `turnPromptId`, `sentAtMs` and `brief` (`asked` / `other`, on a subagent's first lines).
- **On tool results**: `toolResultFileRefusal` (`{reason}`: `path_not_found`, `text_not_found`, `part_too_large`, `changed_since_read`, `no_change`…), `toolResultRemedy` (`{kind: allow_rule, tool}`, `removal_refused`, `advice_to_claude`), `toolDenialBeforeRun`, `toolCallEnded` (`stopped_before_run` / `stopped_during_run`), `holdsPersonsWords` and `toolResultScreened`.
- **On `assistant` lines**: `madeBy` (`model`, or `other` on the `<synthetic>` ones), `toolInputStreamMs`, `staysIfReplyIsCut`, `streamCutCause` (`watchdog`) with `truncatedAfterOutput`, and `apiError` / `apiErrorType` / `apiErrorParams`. The last one carries `rate_limit_info` with `resetsAt` and `rateLimitType` when a reply hit a usage limit.
- **On every role**: `toolLimits` (`{tools}` / `{disallowedTools}`), the tools an agent was allowed.

A prompt with pasted text in it wraps the paste in `<pasted_content id="…">…</pasted_content id="…">`, inside the string the user typed. That happens in 87 prompts here, from 2.1.277 on, and the app does not know the tag yet ([the register, 2.1.334](AI_CLAUDE_CODE_VERSIONS.md#21334)).

**Since CLI 2.1.300 the transcript also records every API request** — "so a transcript you choose to share can reproduce a request exactly", says the changelog. Three line types, first written here by 2.1.303: `api-request` (one per request: `id`, `querySource`, a `shapeHash`, and `params` — `model`, `betas`, `max_tokens`, `thinking`, `context_management`, and the effort in `output_config`), `api-request-shape` (the request's system prompt and tools, once per `shapeHash`) and `api-request-blob` (content-addressed by `hash`, a `message` with `role` and `content`). **The blobs carry `message.content`** with `text`, `tool_use` and `tool_result` blocks — copies of what the conversation already holds, sometimes in the form the API saw rather than the one the transcript drew, plus the context injected into a request (CLAUDE.md, `gitStatus`) that the transcript otherwise keeps only in `attachment` lines — and no `uuid` and no `timestamp`. So anything that walks `message.content` without checking the line's `type` reads them as conversation: the deep scan did, until it learned to read `user` and `assistant` lines only ([AI_SEARCH.md](AI_SEARCH.md#two-corpora-and-the-split-is-the-whole-design)). They are a few percent of the corpus by bytes, and a much larger share of a file written since.

**A request is joined to its reply, and to the request before it.** The `api-request` line is written before the reply, whose `requestRef` is its `id` — one to one per `message.id`, 4,907 replies here — and it is delta-encoded: `base` names the previous request, `keep` how many of its messages were sent again, `tail` the hashes of those added. So a request with no `base` started a new chain and sent everything afresh (a session's first request, a resume, a compaction), and one whose `keep` is smaller than its base's `keep + tail` rewrote something earlier. `params.thinking` is `{type, display}` and the effort is `params.output_config.effort`. Since 2.1.332 a request also carries `thread` (`{type: "create"}`, or `{type: "continue", previous_message_id}` naming the reply it follows) and `echoWireToolInputs: true`, and since 2.1.337 an `account` (a 64-hex digest). None of them changes how messages are resolved: 7,700 requests sampled across every version from 2.1.303 to 2.1.352 rebuild with no message left unresolved. The shape (`shape.system`, `shape.tools`) is written once per `shapeHash`. `requestReader` (`server/src/core/requests.ts`) reads all of it for the parser and the enricher alike, and `MessageItem.request` / `SessionDetail.requests` carry it; what it is for is in [Tokens and context](AI_COST_AND_CONTEXT.md#re-cached-context--the-most-expensive-thing-in-the-corpus). A `thinking_drop` attachment (2.1.310+: `requestId`, `newlyDropped.reason` such as `prefix_mismatch`) names the request that dropped thinking blocks; the 3 here all sit on the first request after a compaction, which is never a re-cache, so nothing reads it.

**A message is a blob only when the transcript does not already hold it as sent.** Every other hash in a `tail` names the transcript itself, hashed the way the CLI does it (read out of the 2.1.312 bundle):

- **A run of lines is one message**: consecutive `user` lines, or consecutive `assistant` lines of one `message.id` (a reply streams one block per line). Lines of any other type in between do not break a run; a `compact_boundary` does.
- **Its hash** is the sha256 of `{"content":[` + each block as JSON with **its keys sorted and every `cache_control` left out** + `],"role":"…"}`. Every prefix of a run is one, because a reply is hashed again with each block it streams.
- **Measured over the corpus**: 5,865 requests in 109 transcripts, 1.9M message references, **0 unresolved**. Of the distinct hashes, 10,981 are blobs and 11,941 transcript runs.
- **What ends up as a blob** is what the CLI injected or rewrote: CLAUDE.md and the other `<system-reminder>`s, a compaction's summary, `The user hasn't heard from you in a while…`, and `tool_addition` blocks for tools loaded mid-session. Several of those arrive as `system`-role messages, which the conversation never draws.
- **"New in this request" is a position, not a hash**: the last `tail.length` messages of the list. Two identical messages (an empty result read twice) share one hash.
- **So is which copy a message is.** A prompt typed twice, or `/compact`'s caveat, puts the same run in the transcript twice under one hash. A request's n copies of a hash are the last n written before the request, in order. Taking the last one written anywhere would point an early request at a line written after it. Measured over 6,145 requests: no message resolves to a line written after its request.
- **A chain never leaves its file** (0 foreign `base` here). Subagent transcripts record their own (`querySource` `agent:*`, 24 transcripts); main ones say `repl_main_thread`, or `sdk`. 152 of 5,366 requests in main transcripts have no reply: interrupted, refused, or in flight.
- **One system block is never recorded**: the one starting `x-anthropic-billing-header:`, which the CLI filters out of the shape. So `requestDigest` reproduces on a rebuilt body only where no such block was sent (4 of 312 sampled, each exactly), and every rebuilt request lacks it.

`core/requestBodies.ts` holds all of it; what the viewer makes of it is in [The viewer](AI_VIEWER.md#the-request-a-reply-answered).

**There are no `type:"summary"` lines** (that was the pre-2.1 format). Titles are sidecars appended repeatedly over a session's life — `custom-title`, `ai-title`, `agent-name` — so always take the **last** occurrence. Precedence: `customTitle` → `aiTitle` → `agentName` → last `last-prompt`.`lastPrompt` (pre-truncated ~200 chars) → first non-`isMeta` user message with string content → session UUID.

**Thinking blocks are empty in recent CC versions**: `{"type":"thinking","thinking":"","signature":"..."}` — only the signature is persisted. Some older sessions carry plaintext thinking, so the UI must not assume the text exists either way. Censused across the corpus: **5,460 blocks, 396 with text (7%)**, and it is not a clean cutoff by version — 2.1.202 (158/158) and 2.1.219 (211/211) are whole, 2.1.229 has 24 of 867, 2.1.233 three of 1,654, and 2.1.200, 2.1.220–228, 2.1.232 and 2.1.234 have none at all.

**Why a thinking block is empty: the request did not ask for its text.** Every request since 2.1.303 records `params.thinking.display`, and that is what decides it (2.1.312 bundle and corpus):

- **`updates`** is what an interactive CLI sends unless the user has turned `showThinkingSummaries` on in `settings.json` (default off). The API returns the reasoning as an encrypted `signature` alone, and only narration comes back as words ([below](#narration-is-not-thinking)). Under `updates` here: 4,029 thinking blocks empty, 569 with text, and every one of those 569 is narration.
- **`summarized`** is what the setting asks for, and the summary IS written to the transcript. Measured with a throwaway `claude -p … --thinking-display summarized`: a 135-character summary of the reasoning in the `thinking` block, labelled `thinking`.
- **`omitted`** is what `-p` with `text` or `json` output asks for, whatever the setting says, unless `--thinking-display` names a mode.
- **No `display` at all** is what a session that was already open sends once the setting is turned on. The CLI reads the change live and stops adding `updates`, but `summarized` is decided when a session starts. Measured on `cd2180fb`: `updates` until 21:25:05, nothing from 21:25:24, and 18 thinking blocks after it, every one empty. Only sessions started after the change keep a summary.
- **Nothing recovers the text of a block written without it.** The signature is for the API's eyes; the text never reached this machine.
- **The app reads the setting and says so**, never writes it: Settings → Claude, and View ▾ under the thinking switch ([The viewer](AI_VIEWER.md#the-settings-page-is-a-catalogue-and-seven-areas)).

The live status lines the terminal shows while it works are narration in this mode, and narration is on disk. An earlier reading (2.1.234) found summarised thinking on screen and an emptied block on disk. It is superseded by the measurement above: a summary that is asked for is kept.

### Narration is not thinking

**A `thinking` block whose signature says `narration` is a progress note**: what the model wrote between two tool calls. It comes back from the API as a **summary of the note, not its words**, and that summary is all the CLI ever receives: what the terminal printed and what the transcript stores. Measured on `cd2180fb`, the model wrote *"El panel funciona: 781 peticiones, 3 cadenas nuevas, 2 cambios (aquí se ve `Δ tools +EnterPlanMode` en la #699…) y 6 sin respuesta…"*, and the block holds *"El panel funciona correctamente: 781 peticiones, 3 cadenas nuevas, 2 cambios y 6 sin respuesta, con el fallo del contador de filas atribuido a mi script…"*. The API reference says the same for Opus 5.5 under `display: "updates"`: a short summary of each note, billed at the note's full length. These notes are the paragraphs that run between the tool calls in the terminal, and, when the user types while a turn is in flight, usually the only reply their question gets before the turn ends. It is written to the reader, in the reader's own language (every one of the 185 here is Spanish, against English thinking in the same sessions), and it is the **only copy of itself**: nothing repeats it as a `text` block, so reading it as thinking hid it behind a switch that is off by default. That is how `3afb1fae` came to hold a queued question — *"Cuantas pruebas te quedan por pasar?"* — with a visible answer in the terminal and nothing at all under it here, which is the queued prompt's own bug ([below](#queued-lines-attachment--queued_command)) one envelope later.

**The signature is what tells them apart, and nothing else does.** Both arrive as `type: "thinking"`, both carry the same fields, and neither the line, the message nor `apiBlockIndex` distinguishes them. The block's `signature` opens with a short protobuf prefix carrying one length-delimited string — `0x42 <len> <ascii>` — before the opaque payload begins: `…QgRGAI4AUIJbmFycmF0aW9u` is `B` `9` `narration`, `…CBAgRGAI4AUIIdGhpbmtpbmc` is `B` `8` `thinking`. Read it exactly — a byte scan for `0x42`, a plausible length, lowercase ASCII, **and only inside that prefix**, or the scan runs into the payload and can find anything. Over 21,197 blocks it answers exactly three things and never a fourth: `thinking` (1,456, every one of them empty), `narration` (185, one of them empty) and no label at all (19,556 — the 423 with text among them are the old plaintext thinking above).

- **Null is `thinking`, and that is the safe way round.** An unlabelled block is not an old one: it is the normal shape for every model here but one. The label is the MODEL's, not the CLI's — in CLIs ≥ 2.1.258 only `claude-fable-5-1` writes it (1,456 `thinking` + 185 `narration`), while `claude-opus-5` (8,719), `claude-sonnet-5` and `claude-haiku-4-5` write none and produce no narration at all. So a missing label means "this model does not label", never "this is narration", and if the prefix ever changes the commentary goes back to being hidden rather than every stored thought becoming prose the user never saw.
- **It is always alone on its line**: 185 of 185 are the sole block of their `message.content`, and not one shares a line with a `text` block. It is not alone in its MESSAGE — the API message that carries it goes on to make tool calls, which the parser merges into one item by `message.id`, so the item reads `[narration, tool, tool…]`. Filtering the narration out of that left a message whose every visible block was a call, which the viewer draws as a bare tool run with no bubble at all: the prose did not merely hide, its container stopped existing.
- **Its text can be empty** (1 of the 185 here). Nothing to draw, and the same `thinking.trim()` test that drops an empty thought drops it before the label is ever asked.
- Earliest seen: CLI **2.1.258**, which is also where signature labels start. `thinkingKind` owns the test and `narration` is its own `ContentBlock`; how it is drawn is in [AI_VIEWER.md](AI_VIEWER.md#narration-the-prose-that-was-printed-while-the-work-went-past).

**The one prose a tool call does carry is `input.description`** — what the model says it is DOING, as opposed to what the call is. Claude Code requires it for **Bash and PowerShell, 4,907 calls here and 100% of both**; `Agent` and `TaskCreate` carry one too (`TaskCreate` adds `activeForm`, the present-continuous the CLI puts in its spinner), and no other tool has it: 5,057 of 12,612 calls, 40%. It is short, it is the only thing on a `cd … && sed -n '…' | head -45` line that says why, and it is worth surfacing rather than folding away — `toolIntent` is where that decision lives, drawn by `ToolBlock` and indexed under `INTENT_ROLE` ([AI_SEARCH.md](AI_SEARCH.md)).

**Attached images ARE stored, inline and in full**, unlike thinking: a `user` line's `content[]` carries `{type:'image', source:{type:'base64', media_type, data}}` (`base64` is the only `source.type` observed). The viewer claimed "not stored in transcript" for a year and it was simply false. Inlining them in the API response is safe — **33 attachments in the whole corpus, 3.8 MB**, heaviest session 1.8 MB (`9ef9f798`). A prompt queued while Claude was working carries the very same block in its own envelope ([below](#queued-lines-attachment--queued_command)).

- **An image with no text beside it is a real message**, 1 of the 31 lines carrying one here (`6f42e08b`): `content[]` is a single `image` block. It gets a bubble like any other — `isPromptItem` (a text or command block) is what it does not get, so it is drawn without being counted as a prompt. Both envelopes must keep such a line rather than test the text and drop it.

- **Tool-returned screenshots are the same shape and the opposite problem**: 519 image blocks nested in `tool_result.content[]`, **116 MB inside ONE session** (whose transcript is 334 MB). They follow the tool-output rule ([AI_SEARCH.md](AI_SEARCH.md)) — if they are ever rendered it must be on demand, from an endpoint that re-reads the line, never in the conversation payload.
- Base64 must stay out of both search corpora. It does because every text extractor picks named fields (`text`) instead of stringifying blocks — `extractResultText`, `toolResultText` and the enricher all do. One `JSON.stringify(block)` would put megabytes of it into the index.

**`SendUserFile` delivers files by PATH and keeps no bytes at all** — the third shape, and the opposite of both above. The call carries `files[]` (absolute, and both separators occur), `caption`, `status` (`normal` or `proactive`) and sometimes `display` (`render`, absent in 3 of 10 calls). The `tool_result.content` is a plain **string** — `N files delivered to user.` and then one `<path> → file_uuid: <uuid>` per line — and the carrying line's `toolUseResult` holds `caption`, `display` and `attachments[]` with `path`, `size`, `isImage`, `media_type`, `pathValidated` and `file_uuid`. **There is no `image` block anywhere in a delivery**: 10 calls, 19 files, 5 sessions, 0 bytes.

- So the paths are read from the CALL, which is the authoritative list and is never truncated, and the sizes from `attachments`, joined on the path. Never from the result's prose: a filename containing ` → ` or a newline would yield a path that opens nothing, and `file_uuid` — the id of the upload to claude.ai — is worth nothing locally, which is why it is the one field deliberately not carried.
- The bytes live only in the session's temp scratchpad, which is swept. **Up to CLI 2.1.316 that was `%TEMP%\claude\<project-encoded>\<session>\scratchpad`, with `<project-encoded>` the same string as the folder's name under `~/.claude/projects`** — Claude Code slugified the cwd once and spelled it identically in both places, nested cases included (a session launched inside a scratchpad gets a slug built from THAT path, and both sides agree on it), which is what let a session's scratchpad be derived from its index entry instead of re-implementing that encoding. Later sessions use other names: [The temp folder](#the-temp-folder-tempclaude). `f3384d17`'s three PNGs are already gone while `fbc2e20c`'s three are still there, so **"the file no longer exists" is an ordinary state of a delivery**, not a failure — and any check that wants to see a picture has to find its own fixture ([AI_TESTING.md](AI_TESTING.md)).
- The same PNG can be in the transcript twice over and still not through this: `fbc2e20c` also `Read` those files, and a `Read` of an image writes its base64 into `tool_result.content[]` **and** again into `toolUseResult.file.base64` — ~145 KB per line, for one screenshot.

**`ReportFindings` carries a code review's whole product in the CALL** — the fourth shape, and the one where the result is worth nothing at all. A `/code-review` reports through it and is told not to print the findings as text as well, so `input.findings[]` is the only copy: `file` (repo-relative), `line`, `category`, `short_summary` (capped at 60 characters), `summary`, `failure_scenario`, and optionally `verdict` and `outcome`, plus a `level` on the call. **The order is the ranking** — "most-severe first". Since CLI 2.1.328 the schema also offers `severity` (`important` / `pre_existing` / `nit`, "set when the review instructions ask for it"), and since 2.1.352 `branch`, for a review of a stack of branches; read from the tool's schema in the recorded `api-request-shape` lines, because no call carrying either is on disk yet. The `tool_result.content` is the string `N findings reported.` and the carrying line's `toolUseResult` is `{count, findings}`, a normalised copy of what was already sent; nothing is joined from either.

- **A rejected report is an ordinary event, and it duplicates the review.** The harness validates the schema and answers `is_error` with a Zod `InputValidationError` (760 characters of it in `c483a438`, for three `short_summary` over the cap), and the model retries with almost the same list — so one review is two calls carrying 24 findings between them where there were 12. Only the result tells them apart.
- **One session in the corpus used the tool** (`c483a438`, 2 calls, 12 findings), and `verdict`, `outcome` and `level` appeared in none of it. It has since been swept: on 2026-12-17 the corpus held no `ReportFindings` call at all, so a check of the findings card needs a fresh `/code-review` first. They are read as optional rather than defaulted: a verdict nobody reached must not draw as one that was.

### What a call changed

**An Edit or Write records its own diff, and a Bash command can too — beside the result, never in it.** It is on the carrying line's `toolUseResult`; the `tool_result.content` the model was sent says only that the file was updated. Both kinds use one hunk shape — `{oldStart, oldLines, newStart, newLines, lines[]}`, every line prefixed with a space, `+`, `-` or a backslash — so one renderer draws both ([AI_VIEWER.md](AI_VIEWER.md#what-a-call-changed)). The parser reads them by tool name, like every other field of `toolUseResult`, into `ToolResultInfo.diff`; a failed call carries none.

- **Edit and Write: `structuredPatch`**, with three lines of context. 7,556 Edit results here carry one, and the Edits without one are the failed calls. A Write that overwrote (`type: "update"`, 297) carries one too; a Write that CREATED its file (`type: "create"`, 1,712) carries an empty one — its content is the call's input, so the parser keeps only its line count. The same line holds `originalFile`, the whole file as it was (14.9 MB over the corpus), and it is never read: the patch says what changed, the disk says what it is now.
- **Bash: `bashEditDiff`** (2.1.269+) — what changed in the folder WHILE the command ran. Claude Code snapshots the working tree before and compares after, so a program writing at the same moment lands in it too (2.1.293 says so in the CLI's own note). `{files: [{filePath, hunks, created?, deleted?}], moreFiles, changedFiles?, unavailable?, shared?, skipped?}`:
  - **Five files at most get a diff**, each capped at 400 lines or 64,000 characters, and none goes to a binary file, to one that took too long to compare, or to a checkout, merge or pull (2.1.290). Every other changed file counts in `moreFiles` and is named in `changedFiles`, which holds up to 200 paths, the diffed ones included. Blank lines are dropped from the hunks.
  - **`shared`**: another command was running at the same time, so the changes cannot be pinned on this one. `{files: [], moreFiles: 0, shared: true}` — 33 of them here — says nothing changed and nothing else, and the parser drops it.
  - **`unavailable`**: Claude Code could not compare the folder, for some files or for all of them (36 here). **`skipped`**: no comparison was made (none here). A backgrounded command gets nothing.
  - **Only the Bash tool writes it**, never PowerShell, and its schema says it in as many words: "not surfaced to the model".
  - **Whether it is written** is decided in this order, read from the 2.1.312 bundle: `CLAUDE_CODE_BASH_EDIT_DIFF` (`1/true/yes/on` or `0/false/no/off`, anything else ignored); the first of policy, `--settings` and user that sets `bashEditDiffEnabled`; then a `false` in ANY settings file turns it off, while a project's `true` turns nothing on; and with nothing set it is on only in `auto` or `bypassPermissions` mode, and only while the account is in an Anthropic experiment (`tengu_thrifty_sonic`). Settings → Claude reads that chain ([AI_VIEWER.md](AI_VIEWER.md#what-a-call-changed)). Here it was on from the day 2.1.269 shipped with nothing written anywhere — the mode and the experiment did it — until the user set it explicitly on 29 October.
- **Measured here:** 1,055 Bash results in 48 transcripts carry it, 29 of them in subagents' transcripts. 907 diff at least one file (1,568 file diffs, 63 of which change nothing but the line endings), 115 only list paths, and the heaviest session carries 1.8 MB of diffs in its payload.

## Who wrote a `user` line

`user` `message.content` is a **string** or an **array** (the tool_result carrier) — always distinguish. But a string is NOT proof a human typed it:

> **`origin.kind` is what says who wrote the line, and only `human` is the user.** No `origin` field → the human typed it (older transcripts, from before background tasks existed); any kind other than `human` → it did not.

Claude Code injects `<task-notification>` blocks down the same path when a background command or an Agent finishes: 219 of them here across 18 sessions, 80 in `1decb824` alone — which is why that session reported **92 prompts when it really had 12**. All 219 carry `origin`, none is labelled `human`, and no older line carries a notification, so the rule above is exact.

**`promptSource` is not the discriminator** (`typed` / `queued` / `sdk` / `system`): a human prompt sent through the SDK reads `sdk` there, and so do most notifications.

The damage of getting this wrong reaches everywhere a prompt is counted: `userMessageCount`, the daily buckets behind the stats chart, the indexed corpus, the "N prompts" on every fold header, and `hasRealPrompt`, which decides `isEmpty`. (`firstPromptPreview` and the `first-message` title fallback read the head-25 lines only, so no title on this machine ever came from a notification — luck, not design.)

### Task notifications

They are **tool output wearing the user role**, so they follow the tool-output rule: not counted as prompts, not in the search index. `parser.ts` emits a `system` item with the origin as its subtype and the block's own `<summary>` as the text ("Background command … completed (exit code 0)").

**Whether one opens a turn is decided by the ENVELOPE, and the two are cleanly separated** — 175 notices over this corpus, not one sitting between them:

| | Queued: it landed **with a turn in flight** | `user`: it landed **with the turn closed** |
| --- | --- | --- |
| the line | `attachment`, `attachment.type: queued_command`, `commandMode: "task-notification"` (810/810, and nothing else carries it: `prompt` is a person's or an agent's hand-back) | `user`, string content, `origin.kind: "task-notification"` (59/59) |
| `promptId` | **none at all** (116/116) | **its own, fresh** (59/59) |
| `parentUuid` | a line from INSIDE the turn (a `tool_result`) | the line that CLOSED the turn — `turn_duration`, the last `assistant` on `end_turn` |
| its stamp vs its parent's | **negative**, p50 −10 s | **positive**, p50 +78 s, up to 27 min |
| `queue-operation` trail | `enqueue` … `remove`, at delivery | `enqueue` → `dequeue` ~10 ms later, nothing was running |
| what it does | **joins the open turn** (`ensureTurn`) | **opens a turn** |

The queued envelope *means* "a turn was running" — it is the same one a prompt typed mid-turn arrives in, and it gets the same treatment for the same reason: a turn of its own cut the thread where Claude had not stopped, splitting one stretch of work in two and the turn's cost and context badges with it. Its stamp is **when the TASK finished, not when the news was handed over**, so it is legitimately older than the answer above it, and `notice.queued` carries that to the viewer, which draws it on the answers' rail with a chip for the clock ([AI_VIEWER.md](AI_VIEWER.md)).

The `user` envelope is the other half of the same fact: the session had gone quiet and the notification is what woke it, so a real exchange follows and the turn is real. **Except behind another notice** — agents that finish together are delivered back to back, and a turn each leaves all but the last holding nothing but the news.

**The block carries eight fields and only one is noise**: `<task-id>`, `<tool-use-id>`, `<status>` (`completed`/`failed`), `<summary>`, `<result>`, `<usage>` (`subagent_tokens`, `tool_uses`, `duration_ms` — an agent's, and not to be confused with what the transcript bills), `<event>` and `<output-file>` — the last worth dropping (it points at a temp copy of the subagent's own JSONL). Not every producer writes every one, and **`<tool-use-id>` is the field to be careful about, because it is the only link back to what started the task** — `?tool=` resolves it against any `data-tool-id`, so its presence is exactly whether the notice can offer `↑ the call`:

| Producer | Notices | Names a `<tool-use-id>` | It resolves in the same transcript |
| --- | --- | --- | --- |
| Agent | 121 | 120 | 120, to the `Agent` call |
| Background command | 56 | **56** | 56, to a `Bash` (50) or `PowerShell` (6) call |
| `Monitor` event | 1 | 0 — `<event>` and no `<status>` either (`f3384d17`) | — |
| MCP task | 1 | 0 (`670bfd31`) | — |
| `<fork-source>` | 1 | 0 | — |

So **171 of the 175 name a call, and all 171 resolve** — a background command is not the poor relation this used to claim ("`<task-id>` + `<status>` + `<summary>` and nothing else"): it carries `<tool-use-id>` and `<output-file>` too, in all 56 here. An **MCP task** is a tool that outstayed its 120 s and was moved to the background (`<task-id>` of 9 characters, `<status>`, `<summary>` "MCP task … completed.", `<result>` a JSON blob); **`<fork-source>`** is the odd one out entirely — no `<task-id>`, no `<summary>`, no `<status>`, just a paragraph saying this session began as a copy of one still running, which leaves `parseNotification` holding the raw block as its `text`.

**A notice that names no call can still be traced, by its `<task-id>`, and two joins do it** — which is what leaves only the `<fork-source>` line with no origin at all:

- **The agent's `meta.json`**, when the `<task-id>` is an agent's: it records the `toolUseId` that sent it out, and every one of the 31 metas here finds its call. This is the case of an agent that was **resumed** — it files a second report and that one names no `<tool-use-id>` (`15a86025`).
- **The launching tool announces the id in its own `result`**: "Command running in background with ID: …", "Monitor started (task …", "moved to the background as task …", "agentId: …". The sentence differs per producer and is never read — **the id is the join**, and first mention in transcript order is the launch. A `TaskOutput` poll and a `TaskStop` name the same id later, and a `Read` of the task's `.output` file names it in its *input*, which is why only results are searched. Checked against the 177 notices whose answer is already known: same call 177 times, a different one never.

**`<result>` is the whole report an agent handed back, and this is its only copy in the parent transcript** — except in auto mode, where the agent hands its report back in a message of its own and `<result>` only points at it ([Subagents](AI_AGENTS_QUESTIONS_PLANS.md#subagents)). The tool result of the call itself is 1,084 characters of harness boilerplate ("Async agent launched successfully… never quote any part of it"), identical for every call. 53 reports here, 1,076 KB, p50 22.5 KB, max 56.7 KB — so `parseNotification` does not truncate them, where the tool-result limit would halve most.

The same `task-id` **may notify more than once** (its own `<note>` says so: an agent can be resumed with another message). How `<task-id>` and `<tool-use-id>` join a notification to an agent is in [AI_AGENTS_QUESTIONS_PLANS.md](AI_AGENTS_QUESTIONS_PLANS.md).

**Inside a SUBAGENT transcript the same notification is written `isMeta: true`** — that is how an agent learns one of its own agents has finished. The parser drops isMeta user lines (only `/context` survived), so the reports of every nested agent were read and thrown away: 4 of the 37 notifications in subagent files, against 0 of the 69 in session files. Test `injectedOrigin` BEFORE the drop; it is exact — of the 73 isMeta user lines in this corpus, those 4 are the only ones carrying an `origin` at all. Since CLI 2.1.271 a session file holds such lines too: an agent's hand-back that wakes an idle session is written `isMeta` with `origin.kind: "peer"` ([Subagents](AI_AGENTS_QUESTIONS_PLANS.md#subagents)).

**Since 2.1.335 a notification can come twice, the second copy as an `attachment` of type `critical_system_reminder`**: "[SYSTEM NOTIFICATION - NOT USER INPUT] This is an automated background-task event…", with the `<task-notification>` inside it. That covers 62 lines here, most of them in agent transcripts. In the 12 session files that have one, every task id it names also arrives in a `queue-operation` and a `user` or `queued_command` envelope, which is what the app reads. The attachment itself is drawn as nothing and counted as no prompt (`4c0ff8a5`).

### Background tasks

**A background task is anything Claude did not wait for, and the transcript records when it started, not when it is running.** Nothing on disk is a list of running tasks, so "N tasks working" is read by pairing each launch with its end. Two halves, one home each: `taskReader` (server) reads the transcript's side, fed by the two passes that already read the whole file — the parser for the open session, the enricher for the list — and answers `openTasks`; `runningTasks` (shared) asks the live process about each of those, so nothing that is not live counts any. Agents are left out: they are subagents with transcripts of their own ([Subagents](AI_AGENTS_QUESTIONS_PLANS.md#subagents)).

**The launch is on the call's `tool_result` line, and where its id is written depends on the tool** — so it is read by tool name, never by key: `TaskUpdate` writes a `taskId` too (147 here), and that one is the task LIST.

| Tool | Where the id is | Here |
| --- | --- | --- |
| `Bash`, `PowerShell` | `toolUseResult.backgroundTaskId` | 442 + 80 |
| `Monitor` | `toolUseResult.taskId`, beside `timeoutMs` and `persistent` | 37 |
| `Workflow` | `toolUseResult.taskId`, `status: "async_launched"` | 1 |
| `mcp__*` | **the result's TEXT only** — `MCP tool "server/tool" is still running after 120s. It was moved to the background as task <id>…`; `toolUseResult` is the content array and nothing else. Since 2.1.319 a call the server itself runs as a task goes to the background at once, with another sentence: `MCP tool "<server/tool>" started server-side task <f>, running in the background as task <id>` (read out of the 2.1.352 bundle, none on disk yet), which the reader does not match ([the register, 2.1.319](AI_CLAUDE_CODE_VERSIONS.md#21319)) | 430 |

**`run_in_background` is not the test.** A command that outlives its `timeout` is moved to the background too ("Command did not complete within its 400s timeout and was moved to the background (ID: …)"), with a `backgroundTaskId` exactly like one launched there — when first counted, 265 commands carried one against 163 asked for in the input. An MCP call gets the same treatment at 120 s, and its sentence is matched on `mcp__` results only: an `ExitPlanMode` whose plan quoted it matched once.

**Five things end a task, and only the first is a notification:**

1. **A `<task-notification>` with a `<status>`** — `completed`, `failed`, `stopped` or `killed`, any of them, and those four are the only values on disk (measured 2026-12-17) — keyed on `<task-id>`. The reader takes ANY status as an end, which a paused workflow (2.1.321) or an MCP task waiting for an answer (2.1.325) would break if either comes with one ([the register, 2.1.325](AI_CLAUDE_CODE_VERSIONS.md#21325)). Never on `<tool-use-id>`: an MCP task's notification carries none. A `Monitor`'s events come down the same channel WITHOUT a status, and end nothing. **Both are read above the `<summary>` only**, which is where they are in all 3,000 here: below it is what the task SAID, and a monitor on an XML log says `<status>`. **And the line to read is the one that QUEUES it** (`queue-operation`, `enqueue`, whose `content` opens with the tag): it is written when the task ends, where the `attachment` waits for the next pause in the work — of 512 tasks that ended mid-turn, 67 took over 30 s to reach the conversation and one 23 minutes, all that time counted as running.
2. **A `TaskStop` that succeeded**, by its `input.task_id`. It writes no notification at all — 0 of 49 — and its result says `task_type: "local_bash"` or `"mcp_task"`.
3. **A `Monitor` timing out**: unless `persistent`, the CLI ends it `timeoutMs` after it started — 8 of the 12 here end no other way. The CLI (2.1.319) does say so, but as an `<event>` with NO `<status>` ("[Monitor expired after 1m 30s with no events delivered…]"), the very shape of a monitor's ordinary events, so the clock is what ends it and not that line.
4. **The process exiting.** A task does not outlive its CLI ("it does not survive exiting this session", the MCP sentence says). The test is the process: `LiveInfo.startedAt` against the call's stamp. A CLI that takes the session over also files a `stopped` notification for what it finds unfinished, at that very moment and several in ONE (a `<task-id>` each, and `__orphan_summary__:shell` for company; an MCP call gets a `killed` of its own) — and that line is the only thing that closes them when the CLI is OLDER than the calls: a `/resume` typed in one already open keeps its pid and its `startedAt` (measured on 2.1.349).
5. **A plain `idle`** in the pid file: the CLI writes `shell` instead whenever a `local_bash` task is alive ([below](#status-has-four-values-and-one-of-them-says-the-session-is-waiting-for-you)), and PowerShell's are `local_bash` too, and so is a monitor's — measured on 2.1.319: `shell` with nothing but a `Monitor` running, `idle` the moment it expired. Since 2.1.329 the CLI calls a monitor `monitor`, not `shell`, in what its Stop hooks receive; whether the pid file still says `shell` for one is to be measured again ([the register, 2.1.329](AI_CLAUDE_CODE_VERSIONS.md#21329)). It says nothing about an MCP call or a workflow, which are other kinds of task, and nothing while the session is busy or waiting.

**And `shell` says the opposite, for a task the transcript never saw.** A command an AGENT leaves running outlives the agent's report, belongs to no call in this file, and still holds the session in `shell` and wakes it when it ends (measured on 2.1.349). So does one carried over a `/clear`, which moves the process and its tasks to a session that launched none of them. So `shell` with no command counted is one command, unnamed; beside one that IS counted, the status cannot tell and the agent's goes uncounted. The other way round does not hold: with only an MCP task out the CLI writes a plain `idle`, and those are not the exception — 149 of the 316 tasks that ended here with the turn closed and an owner the count knows were MCP calls, against 167 commands — which is why the count cannot be read off the status alone.

**A `/rewind` is not one of them**: it takes the conversation back and leaves the process running, so the reader does not ask which branch a line is on. The one task here launched on a branch since undone (`9ef9f798`) ran seven minutes more and reported on the branch that was kept. **On Windows that changed in 2.1.341**, which stops background commands on a rewind; what such a stop writes is to be measured ([the register, 2.1.341](AI_CLAUDE_CODE_VERSIONS.md#21341)).

Of the 996 launches here (2.1.200 to 2.1.349), the transcript alone closes all but 23: 11 monitors that timed out, and 12 commands that were still running when their CLI ended for good — a few of them `until` loops waiting for a line that never came, which is a task the count is right to go on showing. Rules 3-5 close those. A task stopped by hand from the CLI's own list (`/tasks`) files a `killed` like any other end (2.1.349). **A Workflow holds the session `busy`** while it is out, as an agent does, so it is counted in the working row and never seen at rest.

### Queued lines (`attachment` / `queued_command`)

**Anything that queues while a turn is in flight never comes down the `user` path at all.** It is queued (`queue-operation`, `enqueue`/`dequeue`, a sidecar with no uuid) and delivered as an **`attachment` line whose `attachment.type` is `queued_command`**, its `prompt` holding the payload. It is the only attachment type that is ever a message — the rest are context deltas (`total_tokens_reminder` 1,508, `task_reminder` 745, `deferred_tools_delta`, `skill_listing`, …).

Two things arrive in that envelope, and both were being lost. 144 `queued_command` lines here: **120 notifications and 24 typed prompts**, nothing else — and **`commandMode` is what Claude Code itself calls them apart by**, `"task-notification"` against `"prompt"`, agreeing with `origin` on all 144.

- **Notifications**: 3 of the 5 agent reports in `980751cb` and 4 of the 5 in `b343d4ac`. Reading only `user` lines rendered them nowhere. They join the open turn like everything else in this envelope ([Task notifications](#task-notifications)) — and they must be recognised by the envelope rather than by finding `<task-notification>` in the payload, or a prompt merely QUOTING the tag becomes a notice and stops being a prompt anywhere. Nothing on disk trips that (no crossing in 144), which is why the affirmative test comes first: ask `queuedByHuman`, and only then look at the block.
- **A prompt the user typed while Claude was working**, which is a prompt like any other. **The attachment line is the only copy** — no `user` line repeats the text (checked on all 10 there were then) — and it is a real node of the tree, with the answer hanging off its uuid. The failure was silent and asymmetric: `history.jsonl` keeps every typed prompt, so the Prompts page listed "No te dejes nada" while the session it belongs to showed nothing at all, in neither the count, the daily buckets nor the search index.

**Since CLI 2.1.271 there is a third**: an agent handing its report back while a turn runs — `commandMode: "prompt"` like a typed one, but `origin.kind: "peer"` with `handback: true` (6 here). It is a report, not a prompt, and is read as one ([Subagents](AI_AGENTS_QUESTIONS_PLANS.md#subagents)); the human test below cannot mistake it, since its kind is not `human`.

**`prompt` is a string until an image is pasted into it, and then it is the content-block array a `user` line uses** ([Line types](#line-types)). 141 of the 144 lines here carry the string — every notification does, and only 3 of the 24 typed prompts do not — and all 39 did when this envelope was first read — so the array shape reproduced the whole bug one shape later, on both lines that have it: `str()` answers null for an array, the line was skipped outright, and "No sé que has hecho, pero acaba de aparecer este popup" in `c98565c7` was in `history.jsonl` and on the Prompts page while its own session, its counters and the index had nothing. Read BOTH shapes (`queuedText`): text blocks joined for the text, `image` blocks for what was pasted, in payload order. The `[Image #N]` marker Claude Code writes into the text is part of the text, so it needs no handling of its own.

**The test is affirmative — `attachment.origin.kind === 'human'` — and inverting it is the trap.** A notification carries no `origin` whatsoever (`{type, prompt, commandMode, timestamp}`, 120 of 120), so `injectedOrigin`'s rule for `user` lines ("no origin means the human typed it") says the exact opposite here and would turn every one of them into a prompt. `queuedByHuman` is the one implementation — text and images both come through it — and it does not reuse `injectedOrigin` for that reason. **It is also asked FIRST**, before the payload is looked at at all, so nothing a human typed can be read as a notification by its words.

**Its `timestamp` is when it was TYPED, not when it was sent** (13:44:06 against a turn that ended at 13:44:45 in `15a86025`), so it is legitimately older than the answer above it. `MessageItem.queued` carries that to the viewer. A notification's stamp reads backwards for the same reason and says something slightly different — when the TASK finished — and `notice.queued` is what carries that one.

**Nothing in this envelope opens a turn — it joins the one already open** (`ensureTurn`), prompts and notifications alike, because being in this envelope IS the evidence that a turn was running. Claude Code agrees for the prompt: the `last-prompt` written straight after delivery still names the PREVIOUS prompt, in both cases here. A turn of its own cut the conversation where nothing had ended — in `b343d4ac` the line lands between a `tool_result` and three more `tool_use` calls of one piece of work. Drawn inside the thread its clock also stops reading backwards. It cuts the tool run it landed in, and for once that is free: the cut falls BETWEEN items, never inside one, so no assistant message has its calls split across two runs and `costOwner` has nothing to undo (checked: priced entries equal assistant-messages-with-usage, 13/75/609/736, zero double-billed).

### The MCP servers (`attachment` / `deferred_tools_delta`)

**This line is the only record anywhere of which MCP servers a session had**, and until the MCP panel nothing read it: it fell out of the parser's attachment branch unexamined. `/mcp` in a terminal answers for the machine NOW; this answers for a session that ran in August, months later, with the error text of whatever was down that afternoon. **820 lines over 647 files; 445 of the 479 top-level sessions have at least one**, 299 of those with servers of their own and 22 ending with something that never connected.

It is written at CLI startup — line index p50 **3**, max 22, so it is inside the summarizer's head-25 — and **again in full on every resume**, at the point in the file where work continued. Nothing is ever rewritten (one opt-in exception: `CLAUDE_CODE_TRANSCRIPT_LOCAL_GC`, under [Files and directories](#files-and-directories)): `f3384d17` carries three (lines 5, 2230, 4701, 5th–7th August), each re-announcing all 70 tools.

| Field | What it is |
| --- | --- |
| `addedNames` / `readdedNames` | tool names now offered. The MCP ones are `mcp__<server>__<tool>` — **the only evidence a server connected**, because there is no list of servers that worked |
| `removedNames` | tools withdrawn |
| `pendingMcpServers` | plain strings: still connecting |
| `failedMcpServers` | `{name, errorCode, error}` — e.g. `siaqodb` / `CONNECTION_CLOSED` / `"Connection closed"`, `sqlserver-dat` / `CONNECT_TIMEOUT` / `"…timed out after 30000ms"` |
| `needsAuthMcpServers` | waiting to be signed into |
| `wireHiddenNames` | present on 220 lines, **non-empty on none** — unmodelled, not ignored on purpose |

Four rules, each measured, all four implemented in `createMcpTracker` (`parser.ts`):

- **`failedMcpServers` did not exist before CC 2.1.247**, and the boundary is clean: every version from 2.1.247 on writes the field, and no version up to 2.1.246 ever does. So in an older session a server that never connected leaves **no trace at all** in the transcript — not a failure, not even a mention — and the CLI log below is its only witness. All 34 of this corpus's log-only failures sit in such sessions and none in a session whose transcript carries the field, which is what makes the rail's ⚠ (a transcript fact) complete for anything Claude Code writes today and incomplete only for July and August.
- **An ABSENT status list is not an empty one.** The three MCP lists are frequently missing outright — of 599 deltas, `failedMcpServers` was absent in 374, empty in 189, non-empty in 36 — and **CC 2.1.267 writes deltas with all three gone while the failure is still real**. `5121cb77` is the proof: 09/09 `siaqodb` failed, 10/09 the fields are not there at all, 11/09 `siaqodb` failed again. Reading absence as "nothing is failing" invents a recovery that never happened. **Present ⇒ the whole truth for that instant; absent ⇒ says nothing.**
- **`needsAuthMcpServers` holds a DISPLAY name, not the key.** The only value in the corpus is `"claude.ai Canva"` while its tools spell it `claude_ai_Canva`; `pendingMcpServers` and `failedMcpServers[].name` do use the key (`siaqodb`, `sqlserver-dat`). So servers join on a normalised key — lowercase, every run of non-alphanumerics to `_` — and the tool slug wins for display. Join on the raw string and one server becomes two rows.
- **The three lists describe ONE instant, so they are read together** — every claim applied before anything asks who LEFT a list. Read one at a time, a server that goes from `pending` to `failed` in the same line moves twice: out of `pending` into the `unknown` of having no tools, then into `failed`. `83b844a0` showed it plainly — `pending → unknown` and `unknown → failed`, six lines of history about three servers that had simply timed out.
- **Leaving a bad state resolves by the tools**: connected if any were ever announced, `unknown` if not. All 34 such transitions here are that same connector leaving `needs-auth`, and every one has tools.
- **`removedNames` is NOT a disconnection, but it IS a withdrawal — and the two levels take it differently.** A SERVER does not stop having been connected because its tools were parked, so its status never reads this list. A TOOL does stop being offered, and the file says so outright: `9941d852` reopened on 12/09 with six tools added (`set_content_adf`, `edit_content`, …) and `update_comment`/`update_issue` removed, because the server itself had changed between the two runs. Reading only `addedNames` listed all nineteen as if they were still there.
  - **It needs the whole SEQUENCE, not a tally**, because removal is usually temporary: 86 tools are removed and later re-added across this corpus against **4** that stay gone (the two of `9941d852`, and the account connector's two in `797db462`). Only the last word on a tool counts — `readdedNames` and `addedNames` both undo it — and the removals must be applied AFTER the additions of the same line, since one line can do both.
  - **A name removed that was never added creates nothing.** It is a tool this session never had.
  - **"Withdrawn", never "gone".** The transcript cannot tell a server that dropped the tool from the tool budget parking it: `9941d852` is the first and `797db462` the second, and they look identical on disk.

**An event is only a real change**, which is what collapses those three identical re-announcements of `f3384d17` into one and keeps the `pending → connected` of `4b0aa12e` six seconds after startup. 276 of 299 sessions have exactly one moment; the most is 16.

**There is no reliable way to group these by CLI run, so nothing tries.** `session_id` is absent from most of them (they are written before any request goes out — `enricher.ts` already comments on the same thing), and "re-announces the built-in tools" is a false discriminator: deltas of 2 tools do it every time plan mode is toggled. The timeline of stamped events says the same thing without inventing a structure the file does not have.

Every one of the 820 carries a `uuid`, so `replayFilter` drops a replayed copy for free. One sibling type is unread: `deferred_tools_record` (91 lines) holds `name` + `description` + `input_schema` for the tools a `ToolSearch` actually fetched. The other, `mcp_instructions_delta`, is part of [what a session was given](#what-a-session-was-given).

### The CLI's own MCP logs — the only place that says WHY

`%LOCALAPPDATA%\claude-cli-nodejs\Cache\<encodedDir>\mcp-logs-<server>\<ISO>.jsonl`. **The third place on disk this app reads**, after `~/.claude` and the temp scratchpad, and it exists for one reason: the transcript knows *that* a server failed and this knows *why*.

743 files, 8,005 lines, 2.1 MB, 17/07 → today. Two shapes, `{debug, timestamp, sessionId, cwd}` and `{error, timestamp, sessionId, cwd}` — `error` is the server's own **stderr**, or a `Connection failed (CODE)` line.

Three facts make it usable, and each was measured:

- **`sessionId` is on all 8,005 lines**, so the join to a session is equality rather than a guess.
- **The project folder is the index's own `encodedDir`** — the CLI slugifies the cwd once and spells it identically here, in `~/.claude/projects` and in the temp scratchpad (17 of the 19 folders here match a projects dir exactly). Nothing re-implements that encoding.
- **Coverage where it matters is total**: all **23 of 23** sessions whose transcript records a failure have a log. Logs reach back to 17/07 and so does the oldest transcript, so nothing is missing today — but nothing promises that either, and a session older than the logs is an ordinary `available: false`.

What it adds over the transcript, in one comparison. `siaqodb` has read `CONNECTION_CLOSED — "Connection closed"` for months; the log says:

> `Server stderr:` **`The build failed. Fix the build errors and run again.`**

And `sqlserver-dat`'s `CONNECT_TIMEOUT` turns out to be *"Sources changed, rebuilding MCP server. This can outlast your MCP client's connection timeout: if the server shows up as timed out, just reconnect it."* Neither sentence is anywhere in `~/.claude`.

Also here and nowhere else: `Successfully connected (transport: stdio) in Nms` — the real handshake, 10,267 ms for `sqlserver-dat` in `b7505527` — the server's declared capabilities, and every tool call with its own duration.

**It is read lazily, by its own endpoint** (`/api/sessions/:id/mcp-logs`), because answering means reading a project’s whole log folder and filtering it by session — 239 files and 670 KB at the busiest project here — and no conversation should pay for that. Its stderr carries connection details (`MCP SQL Server initialized for localhost\SQLENTDEV:1433, Database: dat1, User: pccom`): local-only, so not a leak, but it is drawn and never indexed.

### What a session was given

**The transcript announces everything Claude is given besides the conversation**, each kind in an `attachment` type of its own, written before the first request and again when it changes or the session is resumed. `core/loadedContext.ts` reads them. Measured on 22/12/2026 over 1,156 main transcripts:

| `attachment.type` | What it holds | Where it is |
| --- | --- | --- |
| `instructions` | `files[]`: `path`, `type` (`User`, `Project`, `Local`, `AutoMem`) and the whole `content`, in the order Claude gets them | 609 sessions, all of them CLI ≥ 2.1.263 |
| `nested_memory` | one such file, loaded when something it applies to was touched: a subfolder's CLAUDE.md, a rule with `paths` | 73 sessions |
| `skill_listing` | `names[]` and the list as text (`content`) | 1,071 |
| `agent_listing_delta` | `addedTypes` with `addedLines`, `removedTypes`, and `builtInTypes` in recent versions | 1,071 |
| `mcp_instructions_delta` | `addedNames` with `addedBlocks`, `removedNames` | 250 |
| `output_style` | the style's name, once per turn | 34 |

- **An `instructions` line with `changed: true` is a patch; without it, the whole list.** On a resume or a compaction the CLI writes only the files whose text differs from what the session had: 92 of 93 such lines hold nothing unchanged. Read as the whole list, they lose every file that did not change. A file that is gone is named in `removed`, a list of paths no session of this corpus had: it was measured by deleting one between two runs. A line without `changed` never dropped a file here (77 of 77).
- **An `@import` and a file of `.claude/rules` are entries of their own**, both `Project`, after the file that brings them. No `instructions` line names a project's files when the session runs inside Claude Code's own temp folder (`%TEMP%\claude`), so a scratchpad is no place to test this.
- **"None" and "not written" are told apart by `environment`.** It arrived in 2.1.263 with `instructions` and is written even where no file was loaded (94 sessions). A session with neither predates both.
- **The text is not always the file's**, so a plain comparison calls an untouched file changed. Measured with 2.1.355: outer blanks go and line endings stay; frontmatter goes; an HTML comment that is a block of its own goes, whatever follows it on the line stays, and one inside a line, a list, a quote, a `<div>` or a code block is kept. A MEMORY.md is cut at 200 lines or 25,000 characters, counted once its comments are out and at the end of a line unless that one line is over by itself, with `> WARNING: MEMORY.md is …` in place of the rest.
  - **So the question asked is whether taking whole comments out of the file can leave what Claude was given** (`sinceLoaded`, `shared/src/instructionText.ts`), never which ones the CLI takes out. Repeating its Markdown rules was tried, and every odd file found another way to call itself changed. The cost: an edit to spacing alone, or a comment Claude never saw, does not count as a change.
  - Of the files here nobody had written to since a session loaded them, all 32 come out equal, and so do 28 files written to be difficult.
- **What brought a nested file in has to be looked for.** The calls of one reply run together, and the files they all brought in are written after the last result, so the result just before often names another call. The one to credit opened a file in that folder (Read, Edit, Write), or is a command naming the folder, or was the reply's only call. For a rule with `paths` (`isRule`) only the last holds: what brings it in is a file it is about, never one in its own folder. A Grep or a Glob naming it is no evidence: here a Read was always beside it. Of 121, 117 have one and nothing says which for the rest.
- **`isInitial: true` is a whole list, for skills and agents alike**, so a name missing from a later one is no longer offered. Otherwise the line adds, and may name again something already there with new wording.
- **A skill's description runs until the next NAME, not until the next dash**: `claude-api`'s holds lines of its own that start with one. An entry can carry a second name, `- ship-local (ship): …`, which is what the user types, and can be the bare name with no description. A file that states no description is listed by its first line, without the `#` of a heading and cut to 100 characters with `...`.
- **The list says what a skill is called and never where it lives.** One that was USED usually leaves that: an `isMeta` line after the call opens with `Base directory for this skill: <folder>`, and newer versions add `invokedSkill: {name, path}`, where `path` starts with `plugin:`, `bundled:` or `projectSettings:`. `sourceToolUseID` names the call; without one, it was the command typed just before. The folder wins over the word, because the CLI calls a skill claude.ai synced down a plugin's. A command file leaves neither, only `toolUseResult.commandName`, and its name can have a prefix too (`.claude/commands/frontend/build.md` is `frontend:build`), so a prefix alone does not make a plugin. A `dynamic_skill` line names the folder of a project skill found on the way (`skillDir`), used or not. Where the session already had one of that name, the new one is offered as `apps/web:deploy`, and its folder is `skillDir\deploy`.
- **For the rest, `core/skillFiles.ts` looks on today's disk** and says how sure it is. Skills live in `.claude/skills` and `.claude/commands` of the session's folder and of every folder above it, in `~/.claude/skills`, in `skills/synced/<account>` (offered as `anthropic-skills:<name>`), in `plugins/synced/<account>/<plugin>~g<N>` and in each `installPath` of `plugins/installed_plugins.json`. Of two project folders with the same skill, the nearest to the session wins (measured); between a project's and the user's nothing here says which, so both are given. Claude Code's own have no file at all, so "no file and no prefix" is what identifies them.
- **A skill with `disable-model-invocation: true` is not on the list**, so the list is what Claude was offered and not what was installed.
- **Hooks, permissions and settings are announced nowhere.** Only a hook that ran leaves a trace.

### The stop marker (`[Request interrupted by user]`)

**When the user presses stop, Claude Code closes the turn by writing a `user` line that looks exactly like a message**: `message.content` an ARRAY holding one `text` block, the marker and nothing else, no `origin`, `isMeta` false. Two wordings, 9 lines over 7 sessions here — `[Request interrupted by user]` (6) and `[Request interrupted by user for tool use]` (3), the second when the stop landed on a tool call.

**So the text IS the discriminator, and nothing else on the line is**: `origin.kind` says "the human typed it" (there is no origin), the array shape says "tool results" (there are none), and read either way it became a prompt bubble quoting words nobody wrote — plus a prompt in every count above it. A typed prompt can never be confused with one: a typed prompt is a string ([Who wrote a `user` line](#who-wrote-a-user-line)).

**It carries the interrupted turn's own `promptId` and JOINS that turn** (9 of 9). It is always the last thing in it, always follows a `tool_result` or the prompt itself, and a turn of its own left it holding the turn's cost badge — the badge belongs to the prompt above. `803312ad` is the one that arrives with no turn open in this run, so the `promptId` is still worth keeping.

The reply it cut short is billed and stays; what follows is often an assistant line reading `No response requested.` — an artefact of the SDK, not an answer.

## The tree: rewinds, forks and replays

**A transcript is a TREE, and a `/rewind` leaves a whole branch in it.** Nothing is ever deleted: the new prompt is re-parented onto the message the user went back to, and the abandoned branch stays in the file forever. Claude Code walks `parentUuid` from the last line and shows only what is still connected — so a viewer that reads the file in order invents conversation, which is exactly what `c0f70eda` did: 9 turns, including 8 "You've hit your session limit" exchanges, drawn between the compaction and the live answer. `parser.ts` marks them (`MessageItem.discarded`) and the viewer folds them behind one header — folded, never dropped: they were really said and really billed.

Three rules, each bought with a wrong answer on real data:

1. **A compaction breaks the chain.** The boundary has `parentUuid: null` and `logicalParentUuid` pointing at the pre-compaction tail (56 of 56 mid-file roots in this corpus are boundaries, and all 56 carry it). Without that bridge the walk stops at the last compaction and **99.9% of `cae7f9f5`** reads as discarded.
2. **An edge resolves to the LAST occurrence of the parent before it.** A replayed stretch repeats uuids verbatim and the conversation continues from the COPY (`b3062149` is written at line 5492 and again at 8265; line 8266 attaches to the second). Resolving to the first re-attached that edge a day earlier and condemned **2,147 real lines of `0f5b1c8b`**.
3. **A branch holding a `compact_boundary` is never folded away.** A boundary is Claude Code stating that this stretch *became* the context that followed, so it happened whatever the tree says — and the viewer's "earlier context" sections are built from those lines. This keeps 4,163 lines of `0f5b1c8b` visible.

Anything the walk cannot reach (a parent not in the file — 3 sessions here) is **left visible**: showing an abandoned message is a far smaller error than hiding a real one. Same reason a turn cut in the middle is not split — two halves would each claim the turn's cost badge — it carries a "rewound away" notice instead.

**One message can have several abandoned branches, and they are not one stretch.** Rewinding twice to the same point leaves one branch per rewind, all siblings of the live one: `277ac189` in `c0f70eda` has three children — `/review PR 1968` (15:21, 9 turns, cut by the first rewind), `Estado actual?` (17:38, 2 turns, cut by the second) and the conversation that stands (18:49). They are adjacent in the file, so folding "consecutive discarded turns" merged them into an 11-turn stretch dated 15:21 → 17:39, **a span nothing ever occupied**. The parser therefore reports WHICH branch cut each message away (`MessageItem.discardedBranch` = the uuid that starts it) and `groupTurns` only merges turns sharing one.

**Claude Code's own title and `last-prompt` go stale across a rewind**: `c0f70eda` was still called `❯ /review PR 1968 … (Branch)` (`custom-title`, `agent-name`, and `name` in `sessions/<pid>.json`) after that very prompt was discarded, and `last-prompt.leafUuid` still pointed at the abandoned branch's last line. The sidecar leaf is NOT a way to find the live branch, and the app shows the stale title faithfully because that is what Claude Code shows.

### Forks (`forkedFrom`)

**Real ancestry has exactly one source: `forkedFrom`** (CC 2.1.220+), `{sessionId, messageUuid}`, stamped on every line `/branch` copies — with `messageUuid` equal to the line's own uuid, i.e. "this line is a copy of that message".

A `/branch` copies **the live context and nothing else**: from the last `compact_boundary` to the end of the parent, every uuid-bearing line (86 of the 146 lines in that range for `c0f70eda`; the 60 skipped are all sidecars). Consequences:

- The copies keep their **original uuids and timestamps**, so one uuid now exists in two files.
- `pr-link` is not copied, so a fork shows no PR badge though it is the same work.
- Subagent transcripts are not copied either: the `toolUseId`s of a copied Agent call resolve only under the parent.
- The carried-over tokens were billed in the parent — see `carriedOverUsage` in [AI_COST_AND_CONTEXT.md](AI_COST_AND_CONTEXT.md).

A `compact_boundary` on a fork carries its own `forkedFrom` too (it also carries `preCompactDiscoveredTools`, the deferred tools that had loaded — 23 in `c0f70eda`).

### Replayed segments

**Sometimes a whole previous segment is re-appended**: boundary, summary and every message that followed it, verbatim except for a `parentUuid` re-threaded onto the summary, keeping their **original timestamps**. 2,072 lines of `0f5b1c8b` (2 of its 8 boundaries) and 17,678 of `cae7f9f5` (23 of its 41), always written in the same millisecond as a real boundary, at the end of the segment being closed.

Read as new messages it **invents context that never existed**: 9 segments instead of 7 and 42 instead of 19, two of them holding prompts with no answer, the real ones closed by the *duplicated* boundary so their header quoted the wrong compaction and ran 12/08 → 06/08, backwards. And because assistant lines merge by `message.id` across the whole file, a replayed chunk appended its text to the item written days earlier — 108 answers printed twice.

**So a uuid seen twice is a replay of the first, and every full parse must drop it** (`replayFilter` in `jsonl.ts`, applied by `parser.ts`, `enricher.ts` and `deepSearch.ts`; the search index already deduped its own blocks by uuid+text, which is why search alone never showed this). Keep the FIRST: it is where the exchange happened and the one that carries the billed tokens — **a replay's top-level `usage` counts are zeroed** (only its `iterations[]` keeps the figures), so Claude Code does not bill it either. That zeroing is why token totals were the one thing this never corrupted.

The `/compact` line is replayed on its own too — see compaction in [AI_COST_AND_CONTEXT.md](AI_COST_AND_CONTEXT.md).

### `session_id` is a RUN, not an ancestor

Every message carries `sessionId` (the file it belongs to) and, once a request goes out, `session_id`. They differ whenever a session is resumed from a *fresh* CLI: that process gets its own session id at startup and stamps it on everything it appends.

Read as "history copied forward from an ancestor" — which this documentation claimed for a year — it produces an ancestry that is **backwards and mostly imaginary**: the ids point at what CONTINUED the session, they arrive at the END of the file with the NEWEST timestamps, and 15 of the 17 belong to 1-line stubs holding no conversation. Checked across all 22 occurrences here: **not one is a copy** — zero of their uuids exist in the other session's file. (`/resume` typed in a fresh CLI is recorded in `history.jsonl` under that CLI's id, which is how the chain was finally reconstructed: `0b70de12` ran `/resume` at 13:06:45 and wrote 176 lines into `b399c159`.)

The app keeps them as `runIds` and says "resumed ×N", never as lineage.

## Live sessions and streaming

`sessions/<pid>.json` lists what is running: `sessionId`, `cwd`, `status`, `pid`. **Verify pid liveness with `process.kill(pid, 0)` before trusting an entry** (on Windows, treat `EPERM` as alive).

**And verify the pid is still the same process.** Windows hands a freed pid to whatever starts next. A file left by a CLI that never cleaned up — after a crash, or for every one of them after a reboot — passes the liveness test for as long as some unrelated program holds the number: the session shows LIVE, and the guard refuses to open it.

- `procStart` is the CLI's process creation time, as a FILETIME in a string. It equals `Win32_Process.CreationDate` to the microsecond (measured on all six files open at the time).
- The CLI's own list skips a record whose pid started at another moment, but **leaves the file on disk** (2.1.312 calls it `"recycled"`).
- `core/live.ts` asks WMI once per pid and `procStart` — one PowerShell, about 650 ms, for any number of pids — and keeps the answer while the pid stays alive.
- A record is trusted on its pid alone, as before, when it has no `procStart`, when its `procStart` is in .NET ticks (above 3×10¹⁷, in local time, written when the CLI had to ask PowerShell itself), or when the question fails. A failed question never hides a session.

### `status` has four values, and one of them says the session is waiting for you

Read out of the 2.1.239 binary rather than guessed from what this machine happens to have written — which for a year was only two of them, and left the field typed `string // "idle" | "busy" | ...`:

```js
Ybv = ["busy", "shell", "idle", "waiting"]        // the whole set; Xbv() validates against it
```

| `status` | What it means | For us |
| --- | --- | --- |
| `busy` | a turn is in flight | working — this is what `isWorking` tests |
| `waiting` | **a dialog is on screen** | stopped, and it wants an answer |
| `idle` | the turn is over | stopped |
| `shell` | `idle` with a background Bash command still running | stopped — nothing about the conversation differs |
| *absent* | a `--print` run (ours included) wrote none; 2.1.349 does, `busy` from start to end | say nothing; the composer answers for those |

`idle` and `shell` are one state to every reader here but one, which is what `LIVE_STOPPED` is for. The exception is the count of [background tasks](#background-tasks): a plain `idle` is the CLI saying no command or monitor is running, and the only word it ever gives about one stopped from its own task list. The CLI computes the pair as `status === 'idle' && <a background Bash still running> ? 'shell' : status`, the test being `Object.values(tasks).some(t => t.type === 'local_bash' && !<finished>(t.status))` (read out of 2.1.318). So `shell` is an idle session with a background Bash command still running — one Claude started with `run_in_background`, say — and never a shell somebody opened.

**`statusUpdatedAt` is "last re-stamped", not "entered this state".** Read out of 2.1.318: every write that carries a `status` stamps it (`...e.status !== void 0 && {statusUpdatedAt: r}`), and the CLI writes one from an effect keyed on the COMPUTED status, on `waitingFor`, and — while a `dialog open` is up — on whether anything is queued behind it. So a background command starting or ending on an idle session restarts it with nothing about the conversation different, so does a dialog of another kind replacing the one on screen, and so does work queueing behind a menu; two dialogs of the same kind in a row (two permission prompts) change none of the three and stay one stamp. Everything reads it through `flipOf` (`shared/src/live.ts`), and everything that draws or sorts by the idle and waiting clocks inherits this.

**`waiting` comes with `waitingFor`, and that field is the only thing on disk that says WHY a session stopped.** Any dialog at all produces it — a permission prompt, an `AskUserQuestion`, a plan to approve, a `/model` picker:

```js
function qyA(e) {
  if (e.workerSandboxPrompt) return "sandbox request";
  if (e.elicitationPrompt) return "input needed";
  if (e.topDialogWaitingFor !== void 0) return e.topDialogWaitingFor;
  if (e.pendingWorkerRequest) return "worker request";
  if (e.pendingSandboxRequest) return "sandbox request";
  if (e.isShowingLocalJSXCommand) return "dialog open";
}
function s_y(e) { return e === void 0 ? void 0 : y2A[e] ?? "permission prompt"; }
```

So the vocabulary is closed and short — `"permission prompt"`, `"input needed"`, `"dialog open"`, `"goal proposal"`, `"sandbox request"`, `"worker request"` — and `"permission prompt"` is by far the commonest, being the `??` fallback for every dialog kind the CLI has no name of its own for. **Show it as written.** Translating it into something friendlier would be this app claiming to know which dialog it was, which it does not.

Measured on this repo's own session, while a question was on screen:

```
23:32:18.684 pid=25996 status=busy
23:32:55.191 pid=25996 status=waiting waitingFor="input needed"
23:34:33.154 pid=25996 status=busy
```

Two things the registry's schema declares and this machine has never written: `tempo` (`active`/`idle`/`blocked`) and `needs`. The CLI reads both defensively, so something else writes them; nothing here reads them until one is actually seen.

**A stop is a TRANSITION, and none of this records one.** `idle` is the resting state of every open session, so the set of idle sessions is only the set of terminals you have open — see `core/notifications.ts` for the memory that turns it into an event, and [AI_ARCHITECTURE.md](AI_ARCHITECTURE.md#where-state-lives) for why that memory is not persisted. Three writes look like stops and are not: a session being born writes its file with **no `status` at all** and then `idle` half a second later (measured), a background command starting on an idle session writes `shell`, and a menu the user pulled up writes `waiting`.

**Do not use the idle-notification channel.** `peerFeatures: ["notify_idle"]` and `messagingSocketPath` in that same file are a real IPC channel the CLI uses to tell other sessions it has gone idle (`cross_session_notify_idle` in the binary, with its own `peer-gone` / `send-failed` states). Subscribing to it would mean talking to the Claude Code process over its named pipe, which is the same line the IDE channel is on and which this app must never cross. The file says the same thing a debounce later, for free.

**That file has no heartbeat: it is written when something CHANGES.** Measured mid-turn, `updatedAt` and `statusUpdatedAt` sat frozen at the start of the turn for 3 minutes while the session was busy. Good news for the live indicator — `idle`→`busy` is stamped at the instant it happens, so the watcher sees it within its 300 ms debounce — a truthful "working since" until the turn is first unblocked, after which `statusUpdatedAt` says when, and the turn's own start is `busySince`. The cost is the other direction: a CLI killed outright leaves the file saying `busy` forever and nothing announces it. Only `pidAlive` catches that, and every reader re-checks it as it reads, so no answer is ever wrong — what was missing is anyone to SAY so, and a page with nothing to ask went on believing a dead terminal still held the session until it was reloaded. That is `Watcher.checkLiveness`: one `process.kill(pid, 0)` per running CLI every 5 s, none at all while nothing is running, and a `live-changed` the moment one is gone.

**A response is written one CLOSED content block per line — never token by token.** Each line of a streamed turn carries one finished block (`thinking`, `text`, `tool_use`) with its own timestamp: 99 of 245 messages in one session span several lines, e.g. `thinking(0)` → `text(168)` → `tool_use:Edit` over 8.0 s. The `user` line carrying a `tool_result` has its own timestamp too, so the span between a call's two lines is its wall time from issue to result recorded (pairing 1:1 over this corpus, no negative spans). That is more than the tool's own run when something sat in between — a parallel batch, a permission wait: against the duration Glob and WebFetch self-report (`toolUseResult.durationMs`, the only tools that write one), the span never undershoots and lands within 20 ms for 72 of the 93 in this corpus (median +6 ms), the rest overshooting by up to 90 s of real waiting. The parser keeps both clocks: `ToolBlock.timestamp` and `ToolResultInfo.timestamp`.

**So the live streaming the CLI and the VS Code extension show cannot be reproduced from disk**, and there is nowhere else to get it: during a turn nothing under `~/.claude` is touched except the transcript (checked — no partial buffer in `paste-cache`, `session-env`, `debug` or anywhere else). The IDE channel (`~/.claude/ide/`, a lock file plus a WebSocket, created only when the CLI runs inside an editor) is the sole path to partial text, and using it would mean posing as an IDE and talking to the Claude Code process — which this app must never do.

What IS reachable is block granularity, and the numbers say why the wait feels all-or-nothing: the silence before an assistant line runs p50 **4.5 s**, p90 15 s; prose blocks are p50 70 chars but reach 3,546, and the big ones land after ~20 s of nothing. `WorkingIndicator` exists to fill exactly that silence, and it says "working" rather than "writing" on purpose — `busy` covers the whole turn, tool calls included.

## Everything here has an expiry date (`cleanupPeriodDays`)

Claude Code deletes its own history, and the app that browses it has to say so — `core/retention.ts` reads the setting and `RetentionPanel` explains it. Verified against the CLI bundle (2.1.228: `jCm` the sweep, `wjv` the transcripts, `aoe` the per-file decision, `rul` the skip reasons, `GV` the cutoff) and the docs.

- `cleanupPeriodDays` is an **integer ≥ 1, default 30**. `0` is not "never", it fails validation — a long retention is spelt `3650`. The sweep runs a few seconds after startup, **at most once every 24 h**, gated by the mtime of `~/.claude/.last-cleanup`.
- It deletes by **file mtime** (`if (!(stat.mtime < cutoff)) keep`), NOT by the last timestamp inside the transcript — which is why the expired count is computed against `SessionSummary.mtimeMs` and is exact. A transcript takes its `<uuid>/` folder (subagents, offloaded results) and its `.ccr-tip.json` / `.precompact.json` sidecars with it, and the same cutoff sweeps `file-history/`, `plans/`, `debug/`, `paste-cache/`, `image-cache/`, `session-env/`, `tasks/`, `shell-snapshots/`, `backups/`, `usage-data/` and orphaned worktrees.
- **`history.jsonl` is never swept** — the Prompts page outlives the sessions it points at (`sessionExists: false`). The one piece of good news in here, and worth saying in the UI.
- Precedence is `["userSettings","projectSettings","localSettings","flagSettings","policySettings"]`, so a project's `.claude/settings.json` beats `~/.claude/settings.json` **whenever Claude Code is started inside it**, while the sweep itself is global. A number shown without checking the projects can be a lie, which is why `readRetention` scans every known project path.
- **An unparseable settings file pauses the sweep entirely** (`settings_unknowable` / `settings_invalid_key_set`), as does a `cleanupPeriodDays` that fails validation — unless managed settings supply the value, in which case it runs at theirs. "Broken settings" does NOT mean "falls back to 30": nothing is deleted at all, and the UI must not state a day count or an expired count as fact while that is true. (Before CC 2.1.203 it *did* fall back to 30 and could delete what a longer value was meant to keep.)
- **Never write any of this.** There is no API for it and the file is rewritten by Claude Code while it runs; the app shows the value, explains the edit and opens the folder. `GET /api/retention` re-reads from disk on every call — that is what makes the Refresh button honest — and logs only what CHANGED since the last read, or every page load would repeat the same warnings.

## Verify

[AI_TESTING.md](AI_TESTING.md) — checks 1, 11 (replays), 15 (retention), 16 (forks and rewinds), 17 (injected and queued lines), 18 (live/working), 28 (delivered files).

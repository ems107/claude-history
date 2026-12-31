# CLAUDE.md

## Read this first

The detail lives in `docs/`, one document per area. **Load the ones that match what you are about to touch, before touching it** — each opens with an `Invariants` list you can read in seconds.

| Document | Load it when |
| --- | --- |
| [Transcripts](docs/AI_TRANSCRIPTS.md) | anything that reads `~/.claude`: the JSONL format, who wrote a line, the tree a `/rewind` leaves, forks, replays, live sessions, retention |
| [Tokens, cost and context](docs/AI_COST_AND_CONTEXT.md) | counting tokens, pricing a message, cost/context pills, re-cached context, compaction |
| [Subagents, questions and plans](docs/AI_AGENTS_QUESTIONS_PLANS.md) | the ⑂ panel, `AskUserQuestion`, plan mode, offloaded tool output |
| [Claude Code versions](docs/AI_CLAUDE_CODE_VERSIONS.md) | Claude Code has shipped versions newer than the last one reviewed, or something broke after a CLI update — the register of what each version changed and what we decided |
| [The viewer](docs/AI_VIEWER.md) | anything under `web/src/`: folding, deep links, highlighting, the find bar, file references, the working indicator, the project filter, the settings page |
| [The phone](docs/AI_MOBILE.md) | anything that has to work at 360px: the breakpoint, the sheets, the Back button, touch sizes, the on-screen keyboard |
| [Search](docs/AI_SEARCH.md) | the index, the deep scan, folding/matching, the paged match list |
| [Architecture](docs/AI_ARCHITECTURE.md) | the scan → summarize → cache → enrich pipeline, a new endpoint, where state lives, containment rules |
| [Running Claude](docs/AI_RUNNING_CLAUDE.md) | subscription usage, the auto-reload, the embedded terminal, the retired composer — anything that talks to Anthropic or spawns `claude` |
| [Remote access](docs/AI_REMOTE_ACCESS.md) | the bind address, signing in, the local/remote split, anything that acts on the server's own desktop |
| [The GIT tab](docs/AI_GIT.md) | the one feature that writes outside this app: the runner, the credential lockdown, the graph, staging by hunk and by line, the bin |
| [Logging](docs/AI_LOGGING.md) | adding logging, or working out what an installed instance did |
| [Distribution](docs/AI_DISTRIBUTION.md) | packaging, the installer, self-update, cutting a release |
| [Windows](docs/AI_WINDOWS.md) | resolving an executable, spawning a process, opening a terminal or Explorer |
| [Verifying a change](docs/AI_TESTING.md) | proving something works — and finding a fixture with the property you need |

Two rules about the documents themselves: **one home per fact** (if it is already written down, link to it instead of repeating it), and **never restate what the code says** — the API shape is `shared/src/api.ts` and the domain is `shared/src/types.ts`.

## What this project is

**claude-history** is a personal, local-only web app that browses ALL Claude Code conversations across ALL projects on this machine — a global version of the `/resume` picker with rich filtering, a full conversation viewer, full-text search, live-session badges and "resume in terminal" actions.

It is a standalone personal tool, **NOT part of the PCCOM ecosystem** (no Jira, no PCCOM conventions beyond the language rule: everything in this repo is written in English).

`~/.claude` is an undocumented internal format, and the rules for reading it — verified empirically, one bug at a time — are the most valuable thing in the repo. That is what `docs/AI_TRANSCRIPTS.md`, `AI_COST_AND_CONTEXT.md` and `AI_AGENTS_QUESTIONS_PLANS.md` hold.

## Commands

Package manager **pnpm**, workspace `shared` + `server` + `web`.

| Command | What it does |
| --- | --- |
| `pnpm install` | install all workspace deps |
| `.\dev.ps1` | **start the dev instance** on `http://127.0.0.1:7434` (builds if needed, detached, opens the browser). `-Build` `-Restart` `-Stop` `-Foreground` `-Seed`, and `-Remote` to bind wide WITHOUT asking the firewall. A phone reaches it the ordinary way instead — remote access on in its own Settings, its own port opened ([Remote access](docs/AI_REMOTE_ACCESS.md), [The phone](docs/AI_MOBILE.md)) |
| `.\preview.ps1` | **start a release-shaped instance** on `7435`, own data folder, subject to the same bind gate a release is — the only way to try [remote access](docs/AI_REMOTE_ACCESS.md) without publishing a release. Same flags |
| `pnpm dev` | Fastify API on `http://127.0.0.1:7434` (tsx watch) + Vite UI on `http://localhost:5173` (proxies `/api`) |
| `pnpm build` | build the web app to `web/dist` |
| `pnpm start` | the Fastify server serves `web/dist` and the API on `http://127.0.0.1:7434` |
| `pnpm start:bg` / `pnpm stop` | launch detached (hidden window) / kill the **dev** port's listener (refuses 7433) |
| `pnpm typecheck` | `tsc --noEmit` in all packages |
| `pnpm package` | build the portable zip — always version `dev`; see [Distribution](docs/AI_DISTRIBUTION.md) |
| `pnpm release -- --version X.Y.Z --notes-file <path>` | cut a release — **only when asked**; see [Distribution](docs/AI_DISTRIBUTION.md) |

The server has no build step in dev: TypeScript runs via `tsx`, and `@claude-history/shared` is consumed as TS source by both sides. Logging needs no flag in any mode ([Logging](docs/AI_LOGGING.md)); `start:bg` runs detached with a hidden window, so the log files are the only trace of anything a background job does.

### Two instances, and the line between them

> **The installed release owns port 7433 and `%LOCALAPPDATA%\claude-history`. Never take either.** It is the copy that always works and the one whose embedded terminal answers while everything else is being rebuilt, so no command in this repo may stop it, rebuild it, or bind its port. Stopping the `claude-history` scheduled task is the user's call alone.
>
> **Everything run from this checkout is the dev instance**, and one flag is what makes it so: `--dev-instance` (in `server/package.json`'s `dev` and `start` scripts) moves the port to **7434** and the whole data folder to **`%LOCALAPPDATA%\claude-history-dev`** — cache, `userdata.json`, its `backups\` and `logs\`, all four resolved from that one name in `config.ts`. `PORT` / `--port` and `CLAUDE_HISTORY_CACHE` still override. The packaged build never passes the flag, so a release is unaffected by all of this.
>
> The two share exactly one thing: `~/.claude`, which both only read. Nothing else is common — not the settings, not the stars, not the logs. The dev instance also starts with the two automatic network calls off (`DEV_SETTING_OVERRIDES`): checking for updates is pointless where none can be applied, and doubled usage reads rate-limit **per account**, i.e. a 429 earned here would blank the release's widget too.
>
> **Always leave the dev instance running after changing it.** The user browses `http://127.0.0.1:7434` and expects to find his edits there — never end a turn with it dead or serving the old code. After any change: `pnpm build`, then `.\dev.ps1 -Restart -NoBrowser`, and check `/api/meta` answers with `devInstance: true`.
>
> **If you are Claude and the user is talking to you through an embedded terminal, restarting the server that hosts it kills you.** The pseudo-terminal belongs to the server, so stopping it takes your `claude.exe` down with everything else — mid-turn, mid-sentence, work in flight lost. `POST /api/server/stop` refuses with 409 while any CLI of ours is alive, but `pnpm stop` and `dev.ps1 -Stop` bypass the API and kill the port's owner outright. This is what the split is for: that terminal normally belongs to the release on 7433, which nothing here restarts. Check anyway when in doubt (`GET /api/sessions/<your-session-id>/terminal` — `running: true` on the port you are about to kill means you are the one about to die), and if that server really must be reloaded, make it the LAST action of the turn, after everything is committed. Verified the hard way, twice, back when the composer was the door.

> **NEVER cut a release on your own initiative.** `pnpm release` publishes a public GitHub release and makes every installed instance offer the update — that is the user's call, always. Commit and push freely; tag and release ONLY when the user explicitly asks for it in that turn. "Finish this feature" is not a request to release it.

## Workspace map

```
shared/src/     types.ts · api.ts · prices.ts · recache.ts · fold.ts · match.ts · searchText.ts ·
                instructionText.ts
                (anything both sides must agree on lives here, and only here)
server/src/
  config.ts     data root / cache dir / logs dir / port resolution, dev-instance split
  core/         scanner → summarizer → cache → enricher → watcher, parser, index,
                loadedContext · skillFiles, search · deepSearch · searchText, usage · autoReload,
                sessionDetails, sessionChat · sessionTerminal · shells · terminalScreen · promptBox · writerGuard,
                gitService · gitRepos · gitParse · gitUndo,
                updates · updateLogImport, logger · logReader, retention, bind
  routes/       the REST surface (shapes in shared/src/api.ts)
  util/         launcher (executable resolution), git (the one runner), sameOrigin,
                localOnlyRoutes, gitBusy, fetchError, firewall, priority, loadMeter
web/src/        React 19 + Vite + Tailwind v4, TanStack Query, SSE
                components/viewer/ is where the conversation is drawn
                components/git/ is the only part of it that writes to a repo
                fonts/ is the only binary in the repo — 3 KB of symbols the
                terminal needs and an Android device turns out not to have
installer/      what ships inside the release zip (pure ASCII, PowerShell 5.1)
scripts/        package.mjs · release.mjs · git-fixture.mjs (the bench the GIT
                tab is verified against — never a real repository) ·
                corpus-shapes.mjs (which Claude Code version first wrote each
                shape in the corpus — the on-disk half of a version review)
```

## Hard rules

- **The app only READS `~/.claude`.** Never write, create or lock anything inside it — `.credentials.json` included. Our writes go to the cache dir, `userdata.json`, its `backups\`, `logs\`, `git-undo\` and `reopen-sessions.json`, and nowhere else. → [Architecture](docs/AI_ARCHITECTURE.md)
- **The GIT tab is the one thing that writes outside all of that, and only where you sent it.** A checkout or a commit changes a folder of the USER's, on an explicit action in that tab and never on its own — nothing else in the app has a verb that reaches a repository. Discarding is the only thing in it git cannot undo, so the bytes go to `git-undo\` first: beside `userdata.json` and never in the cache, because "Clear cache" must not be a way to lose work. → [The GIT tab](docs/AI_GIT.md)
- **And the GIT tab is NEVER exercised against a real repository — not a write, and not a read either.** `node scripts/git-fixture.mjs --reset` builds the bench under `%TEMP%\claude-history-git-fixture`, and a **second** instance serves it on port **7436** with its own `--data-root`, cache, logs and `userdata.json` (7433 is the release, 7434 the dev instance, 7435 `preview.ps1`). Every clone on this machine is the user's working state, including this one: a fetch is a network call somebody did not ask for, a status read races the terminal they have open beside it, and there is no version of "I only looked" that is worth the risk of having been wrong about which verb was about to run. The fixture is also the only place a check can assert exact numbers, because it is built to a fixed clock. **Real repositories are the user's to drive by hand** — if something can only be shown there, say so and hand them the command. → [The GIT tab](docs/AI_GIT.md), [Verifying a change](docs/AI_TESTING.md#the-git-tab)
- **Every session a check starts goes in `%LOCALAPPDATA%\claude-history-dev\test-sessions`**, always the same folder, because they stay in the user's list. Never inside this repository, where Claude would load this file and have this git at hand. → [Verifying a change](docs/AI_TESTING.md#where-a-check-starts-its-sessions)
- **Three folders of Claude Code's are read, and a fourth costs an argument.** `~/.claude` is the transcript; `%TEMP%\claude\…` is the scratchpad; `%LOCALAPPDATA%\claude-cli-nodejs\Cache\…` is the MCP logs, the only place that says WHY a server failed. Each is undocumented and each may change under us, so a new one needs a reason the other three cannot serve, a read that is **lazy and its own endpoint**, and "it is not there" drawn as an ordinary state. All three are addressed by the index's own `encodedDir` — Claude Code slugifies a cwd once and spells it identically in all of them, so **nothing re-implements that encoding**. → [Transcripts](docs/AI_TRANSCRIPTS.md)
- **Every automatic network call is switchable off, and two exist today**: the update-availability check (a conditional GET to `api.github.com`, downloads nothing) and the subscription-usage read. Everything else is user-triggered: fetching prices (`POST /api/prices/fetch` scrapes `platform.claude.com/docs/en/about-claude/pricing.md` — there is no pricing API; preview only, nothing persists until saved, and the parser fails loudly so the UI can fall back to manual editing), applying an update (confirmed, SHA-256 verified), the auto-reload's "Send it now", and the GIT tab's `fetch`/`pull`/`push` — the first ones that reach a **third-party host the user configured**, which is why a remote must be one the repository already has and why the `.git` watcher may never lead to a fetch. **A third automatic one may be added, and costs four things**: a reason a user-triggered call could not serve, its own switch in Settings, OFF by default, and a line in the README. The count is not the rule — the guarantee behind it is, and it is that nothing here reaches the network behind the user's back. The easiest way to break THAT is still by accident, with a voice: the notification narrator offers only voices with `localService`, because Edge's "Natural" ones are synthesised on Microsoft's servers. → [The viewer](docs/AI_VIEWER.md)
- **Subscription usage is read-only**: never refresh the token, never write `.credentials.json`. → [Running Claude](docs/AI_RUNNING_CLAUDE.md)
- **The wide bind is earned, never assumed** — an instance listens on the network only with the switch on, credentials set and the Windows Firewall already allowing the port, because a listen with no rule is what makes Windows raise its "allow this app?" dialog. **Nothing this app does on its own may make Windows ask for permission**; the only dialogs allowed are the UAC prompts of the firewall button and of turning administrator terminals on. **A dev instance earns it exactly as a release does** — its own port, its own rule, its own switch — and `--host` is the one thing that skips the gate rather than passing it. The wide bind is still only safe because **a request from another machine gets nothing until it signs in** — those two remain one feature. → [Remote access](docs/AI_REMOTE_ACCESS.md)
- **Every state-changing request must come from our own pages** (403 otherwise). A path or a cwd never comes from the request — it comes from the index, with exactly two named exceptions, each of them a folder the user is naming for the first time and no index could hold: the one a new session is started in, and the one added to the GIT tab as a repository or a scan root. Everything downstream of that second one travels as `GitRepo.id` and is looked up, so the exception ends where it began. → [Architecture](docs/AI_ARCHITECTURE.md)
- **Being at the machine is the root of trust**: a local request needs no password, the credentials can only be set locally, and anything that opens a window on that desktop answers 409 to anyone else. → [Remote access](docs/AI_REMOTE_ACCESS.md)
- **Session renames are local overrides**; the UI always surfaces `originalTitle` beside them. → [Architecture](docs/AI_ARCHITECTURE.md)
- **A starred message keeps its own copy of the text**, keyed on the message's canonical uuid, and starring never invalidates `['session', id]`. → [Architecture](docs/AI_ARCHITECTURE.md)
- **The reading half is ours; the Agent SDK is only used to run Claude.** → [Running Claude](docs/AI_RUNNING_CLAUDE.md)
- **The composer is retired, and no time goes into it.** It was never really used: it is not maintained, it is turned off (`RETIRED_CHAT_UI_MODES`), and its code stays only in case it is ever wanted back. Do not fix it, extend it, test it or review Claude Code changes against it — a change that only reaches the composer is *not applicable*. → [Running Claude](docs/AI_RUNNING_CLAUDE.md#the-composer-is-retired)
- **Only one thing may hold a session's transcript at a time** — the composer, an embedded terminal or a real terminal window — and every door asks `core/writerGuard.ts`, never its own memory. → [Running Claude](docs/AI_RUNNING_CLAUDE.md)
- **Nothing that ends this server or changes how prompts are sent may run while the app is running Claude** — stop, restart, update, clear cache, restore userdata and the two chat settings all refuse while a CLI of ours is alive, **idle ones included**, and the 409 carries the list so the dialog can offer to close them — or, for an update alone, to go ahead and start them again afterwards. The ones that END this process also refuse while a PowerShell is open, and for one reason more: a repository being written to, which nothing left running could finish. → [Running Claude](docs/AI_RUNNING_CLAUDE.md)
- **Every git process starts in `runGit()` and nowhere else.** The flags, the credential lockdown and the command panel's recording all live inside it, so a call site that assembles its own is invisible in the panel and can HANG for ever waiting for a password nobody can type. → [The GIT tab](docs/AI_GIT.md)
- **The embedded terminal runs `claude.exe` with no shell around it**, and the pseudo-terminal belongs to the server rather than to the tab. **A session's PowerShells are terminals of their own**, beside it and never around it. **An elevated one of either has the elevated host as its parent** — started by a scheduled task with no prompt, running those two programs and nothing else, and dying with the server's connection. → [Running Claude](docs/AI_RUNNING_CLAUDE.md)
- **Nothing is typed into a terminal whose prompt box the app cannot see.** The input in the conversation writes to the CLI that is already there, never to a second one, and presses Enter only once its text is in the box. → [Running Claude](docs/AI_RUNNING_CLAUDE.md#writing-from-the-conversation)
- **A session that never became a conversation is nobody's to leave running**, in either door: no transcript means no list, no search, no badge and no URL anyone has, so a CLI on one is closed a minute after the last browser leaves. Everything WITH a transcript keeps its own rule — the terminal no timeout, the composer the cache's hour. → [Running Claude](docs/AI_RUNNING_CLAUDE.md#a-session-that-never-became-a-conversation)
- **Everything in `~/.claude` has an expiry date** (`cleanupPeriodDays`), fixtures included. → [Transcripts](docs/AI_TRANSCRIPTS.md)
- **The installed release is never touched from here** — not its port, not its data folder, not its scheduled task. Everything this repo runs is the dev instance. → [Two instances](#two-instances-and-the-line-between-them)
- **A stop is a TRANSITION, and nothing on disk records one.** `idle` is the resting state of every open session, so the bell keeps its own memory of what each session was doing — in memory, never persisted, because a restart loses the transitions with it. → [Transcripts](docs/AI_TRANSCRIPTS.md)
- **A phone is a supported browser, and the desktop is what must not change for it.** One threshold in three spellings (`max-md:`, `@media (width < 48rem)`, `MOBILE_QUERY`), nothing revealed on hover as the only way to a feature, no `title=` as the only explanation, nothing that can only work on the machine drawn at all (`useHideLocalOnly` — the server still refuses all fifteen), and no route that scrolls the document sideways at ANY width — 768 to 1020 is where the desktop layout is drawn in a window no desktop is, so the rows of the frame wrap there rather than overflow. **And the threshold is crossed live**: a window dragged narrow and a phone turned sideways are the same event with no reload in it, so `useIsMobile()` may decide what is rendered and never whether a hook is CALLED. → [The phone](docs/AI_MOBILE.md)
- **What settings exist lives in `web/src/lib/settingsCatalog.ts`**, and adding one is three edits: the field in `AppSettings`, an entry there, the row in its area file. The rail, the search, the changed-from-default tally and the deep-link anchors all read that one list. → [The viewer](docs/AI_VIEWER.md#the-settings-page-is-a-catalogue-and-seven-areas)
- **A hidden project is unbrowsable, not unreachable.** Everything that browses goes through `visible()` and `index.get(id)` never does; anything that is not browsing asks `findProject` or `projectsAll()` — the GIT tab's discovery is the second — because a folder you chose not to read in a list is still one you may start a session in, or work in. → [Architecture](docs/AI_ARCHITECTURE.md#a-hidden-project-is-unbrowsable-not-unreachable)
- **Never log with `console.*`** in new code. → [Logging](docs/AI_LOGGING.md)
- **Wrap every `JSON.parse` of a transcript line in try/catch.** Lines can be corrupt or half-written, and active files grow while being read.

## Verifying a change

There is no automated test suite: this is a personal tool and it is checked against real data. [docs/AI_TESTING.md](docs/AI_TESTING.md) holds the 81 checks, grouped by area and referenced by number from the other documents, plus the fixture survey — **the session ids used as fixtures expire**, so start there rather than trusting an id you read elsewhere.

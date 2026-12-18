# token-watch

Keeps token and context usage visible while you work, in three places at once:

- **Status line** — context used against the window, as tokens and a percentage,
  with the model and the session's running token total:
  `◐ Ctx 84k/200k · 42% · Opus 5 · Σ 1.2M`. The dot and the colour follow the
  thresholds: green below 60%, amber 60–85%, red above 85%.
- **A pane beside the chat** — a usage bar on the same thresholds, the input,
  output and cache tokens of each of the last 10 turns, running session totals,
  what is holding the context right now (system prompt, tools, memory files,
  messages), and a rough count of how many turns of room are left at the rate
  this session has been going.
- **Alerts** — a toast when context crosses 75%, and again at 90%, suggesting
  you compact or start a fresh session. Each mark fires once per session.

## Where the figures come from

The status line, the per-turn rows and the session totals are the real token
counts the API reported: the engine's own `session.measure` readings and each
turn's `usage`. Nothing is guessed from character counts.

The one part that is estimated is the "what is holding the context" list: those
category figures are the engine's local estimates, the same ones `/context`
shows, and the pane says so under the list. The "turns of room left" line is
also an estimate — it divides the free window by the average growth per recent
turn — and is labelled as one.

It does no polling. Every update is driven by an event the engine already
raises, so the mod adds no timer and no background work to your session.

## What it reuses, and what it adds

Claude Code already has a built-in status line (configurable in settings, with
context figures available to it) and `/context`, which prints a one-off
breakdown of the window. This mod does not reimplement either: it reads the
same breakdown through the engine's own usage API rather than counting
anything itself. What it adds is that the figures are always on screen and
update live, per-turn history that `/context` does not keep, and the threshold
alerts.

## Install

At the prompt of a terminal session:

```
/plugin install token-watch --marketplace kumar232/token-watch
```

From a shell:

```
claude plugin install token-watch --marketplace kumar232/token-watch
```

You will be asked `Add marketplace?`, naming the source
`github:kumar232/token-watch` — answer `y`. Then the plugin's details come up
with the user scope first among the scopes; press Enter to take it. A screen
for the mod's own options follows, and then it is active in that session, with
no reload.

In the desktop app, where `/plugin` does not run: click **+** next to the
prompt box, then **Plugins**, **Add marketplace** with `kumar232/token-watch`,
then **Add plugin**.

This repository is private, so installing works only for people who can read it
on GitHub and whose machine already holds a git credential for github.com — an
SSH key, or `gh auth login` followed by `gh auth setup-git`. The install never
prompts for one.

## Turning it on and off

The pane opens by itself when a session starts. After that:

- `/tokens` — reopen the pane.
- Close it with the pane's own close mark, or Escape while it has focus.
- To stop the status line entry alone, set **Show status line entry** to off in
  the plugin's config menu rows.
- To stop the pane from opening by itself, set **Open pane on start** to off.
- To turn the whole mod off: `/plugin` → disable `token-watch`.

## Changing the thresholds

Every tunable value is in one `CONFIG` block at the top of
`hooks/register.tsx`, and the main ones are also rows in the plugin's config
menu, which win over the block — so you can change a threshold without editing
code:

| Row | Default | What it does |
| --- | --- | --- |
| Amber at (%) | 60 | Where the colour leaves green |
| Red at (%) | 85 | Where the colour turns red |
| Alert marks (%) | `75,90` | Which crossings raise a toast |
| Turns shown in pane | 10 | Length of the per-turn list |
| Open pane on start | on | Whether the pane opens by itself |
| Show status line entry | on | Whether the status line entry draws |

The block also holds the pane title, the command name, how stale the breakdown
may get before it is re-read, and how many turns the "room left" estimate
averages over. Changing the block reloads the mod on the next turn.

## Uninstall

```
/plugin uninstall token-watch
```

That removes the status line entry, the pane and the `/tokens` command. The
mod stores its counts in session state, so nothing of it is left on disk.

## Privacy

The mod reads only this session's own token counts and the context breakdown,
and keeps them in memory for the session. It writes no logs, sends nothing
anywhere, and holds no paths, usernames or keys.

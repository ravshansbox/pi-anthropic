# pi-anthropic

Anthropic web tools and quota display for pi.

## Install

```bash
pi install npm:@ravshansbox/pi-anthropic
```

Add `-l` to install it in project settings.

## Usage

The extension adds Anthropic's server-side `web_search` and `web_fetch` tools to Claude requests that use the Anthropic Messages API. A tool is skipped if the request already has a tool with the same name. Pi does not show or keep the search and fetch results; you only see Claude's reply.

When Claude calls a web tool together with one of pi's tools, the API runs the web call after pi returns its tool results. If other text follows those results, such as a message you send while tools run, the API would reject the request. The extension then marks the web call as failed and tells Claude it can try again.

`./quota.ts` shows the used Anthropic quota in the footer when the active model is from Anthropic and pi runs in the TUI, e.g. `7% 1h29m · 33% 4d` (5-hour window first, then 7-day window, each with time until reset).

- Calls the Anthropic usage endpoint once on session start, then reads the quota from the rate limit headers of each Anthropic response
- Refreshes the Anthropic OAuth token in `~/.pi/agent/auth.json` when needed and writes it back
- Runs `pi -p hi` with the active model when a quota window resets, then reloads the quota (only reloads when the active model is not from Anthropic)
- Appends errors to `~/.pi/agent/pi-anthropic.log`
- Does nothing outside the TUI (RPC, JSON and print modes, including subagents)

## Development

```bash
pnpm install
pnpm run check
```

## Releases

A push to `main` that passes the release checks creates a release, even for docs or CI changes. Features and breaking changes keep their usual version bumps; other changes get a patch release. Rapid pushes can be combined into one release.

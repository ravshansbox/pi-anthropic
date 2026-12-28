# pi-anthropic

Anthropic extras for pi.

## Install

```bash
pi install npm:@ravshansbox/pi-anthropic
```

Add `-l` to install it in project settings.

## Usage

### Web tools

The extension adds Anthropic's server-side `web_search` and `web_fetch` tools to Claude requests that use the Anthropic Messages API. A tool is skipped if the request already has a tool with the same name. Pi does not show or keep the search and fetch results; you only see Claude's reply.

### Local context

The extension also loads `CLAUDE.local.md` from the working directory and its parent directories as a context file. It loads alongside the directory's other context file and directly after it. The agent directory is not searched. This happens on every run, whatever the model, unless pi is started with `--no-context-files` or `-nc`.

## Development

```bash
pnpm install
pnpm run check
```

## Releases

A push to `main` that passes the release checks creates a release, even for docs or CI changes. Features and breaking changes keep their usual version bumps; other changes get a patch release. Rapid pushes can be combined into one release.

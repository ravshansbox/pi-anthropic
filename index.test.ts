import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import extension from './index.ts';

type Handler = (event: { payload: unknown }, ctx: { model?: { api: string } }) => unknown;

type ContextFile = { path: string; content: string };

type AgentStartHandler = (
  event: {
    type: 'before_agent_start';
    systemPromptOptions: { cwd: string; contextFiles: ContextFile[] };
  },
  ctx: unknown,
) => unknown;

function sendRequest(payload: unknown, api = 'anthropic-messages'): unknown {
  let handler: Handler | undefined;
  const pi = {
    on: (event: string, h: Handler) => {
      if (event === 'before_provider_request') handler = h;
    },
  } as unknown as ExtensionAPI;
  extension(pi);
  return handler?.({ payload }, { model: { api } }) ?? payload;
}

const webTools = [
  { type: 'web_search_20250305', name: 'web_search' },
  { type: 'web_fetch_20250910', name: 'web_fetch' },
];

test('adds Anthropic web tools to Claude requests', () => {
  const result = sendRequest({
    model: 'claude-sonnet-4-5',
    tools: [{ name: 'read', input_schema: {} }],
  });
  assert.deepEqual(result, {
    model: 'claude-sonnet-4-5',
    tools: [{ name: 'read', input_schema: {} }, ...webTools],
  });
});

test('adds Anthropic web tools when the request has no tools', () => {
  const result = sendRequest({ model: 'claude-sonnet-4-5' });
  assert.deepEqual(result, { model: 'claude-sonnet-4-5', tools: webTools });
});

test('does not add a web tool whose name is already taken', () => {
  const result = sendRequest({
    model: 'claude-sonnet-4-5',
    tools: [{ name: 'web_search', input_schema: {} }],
  });
  assert.deepEqual(result, {
    model: 'claude-sonnet-4-5',
    tools: [{ name: 'web_search', input_schema: {} }, webTools[1]],
  });
});

test('leaves non-Claude requests unchanged', () => {
  const payload = { model: 'gpt-5', tools: [] };
  assert.equal(sendRequest(payload), payload);
});

test('leaves Claude requests to other APIs unchanged', () => {
  const payload = { model: 'claude-sonnet-5', context: {}, options: {} };
  assert.equal(sendRequest(payload, 'pi-messages'), payload);
});

function sendAgentStart(cwd: string, contextFiles: ContextFile[] = []): ContextFile[] {
  let handler: AgentStartHandler | undefined;
  const pi = {
    on: (event: string, h: AgentStartHandler) => {
      if (event === 'before_agent_start') handler = h;
    },
  } as unknown as ExtensionAPI;
  extension(pi);
  const systemPromptOptions = { cwd, contextFiles };
  handler?.({ type: 'before_agent_start', systemPromptOptions }, {});
  return systemPromptOptions.contextFiles;
}

function withTempDir(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'pi-anthropic-'));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function withArgv(args: string[], run: () => void): void {
  const original = process.argv;
  process.argv = ['node', 'pi', ...args];
  try {
    run();
  } finally {
    process.argv = original;
  }
}

test('adds the working directory CLAUDE.local.md after its context file', () => {
  withTempDir((root) => {
    writeFileSync(join(root, 'AGENTS.md'), 'project rules');
    writeFileSync(join(root, 'CLAUDE.local.md'), 'local rules');
    const result = sendAgentStart(root, [
      { path: join(root, 'AGENTS.md'), content: 'project rules' },
    ]);
    assert.deepEqual(result, [
      { path: join(root, 'AGENTS.md'), content: 'project rules' },
      { path: join(root, 'CLAUDE.local.md'), content: 'local rules' },
    ]);
  });
});

test('adds ancestor CLAUDE.local.md files in ancestor order', () => {
  withTempDir((root) => {
    const nested = join(root, 'nested');
    mkdirSync(nested);
    writeFileSync(join(root, 'AGENTS.md'), 'root rules');
    writeFileSync(join(root, 'CLAUDE.local.md'), 'root local rules');
    writeFileSync(join(nested, 'CLAUDE.local.md'), 'nested local rules');
    const result = sendAgentStart(nested, [
      { path: join(root, 'AGENTS.md'), content: 'root rules' },
    ]);
    assert.deepEqual(result, [
      { path: join(root, 'AGENTS.md'), content: 'root rules' },
      { path: join(root, 'CLAUDE.local.md'), content: 'root local rules' },
      { path: join(nested, 'CLAUDE.local.md'), content: 'nested local rules' },
    ]);
  });
});

test('adds CLAUDE.local.md when the directory has no other context file', () => {
  withTempDir((root) => {
    writeFileSync(join(root, 'CLAUDE.local.md'), 'local rules');
    const result = sendAgentStart(root);
    assert.deepEqual(result, [{ path: join(root, 'CLAUDE.local.md'), content: 'local rules' }]);
  });
});

test('leaves context files unchanged when no CLAUDE.local.md exists', () => {
  withTempDir((root) => {
    writeFileSync(join(root, 'AGENTS.md'), 'project rules');
    const result = sendAgentStart(root, [
      { path: join(root, 'AGENTS.md'), content: 'project rules' },
    ]);
    assert.deepEqual(result, [{ path: join(root, 'AGENTS.md'), content: 'project rules' }]);
  });
});

test('ignores a directory named CLAUDE.local.md', () => {
  withTempDir((root) => {
    mkdirSync(join(root, 'CLAUDE.local.md'));
    assert.deepEqual(sendAgentStart(root), []);
  });
});

test('does not add CLAUDE.local.md twice when it is already a context file', () => {
  withTempDir((root) => {
    writeFileSync(join(root, 'CLAUDE.local.md'), 'local rules');
    const result = sendAgentStart(root, [
      { path: join(root, 'CLAUDE.local.md'), content: 'local rules' },
    ]);
    assert.deepEqual(result, [{ path: join(root, 'CLAUDE.local.md'), content: 'local rules' }]);
  });
});

test('leaves context files unchanged when --no-context-files is passed', () => {
  withTempDir((root) => {
    writeFileSync(join(root, 'CLAUDE.local.md'), 'local rules');
    withArgv(['--no-context-files'], () => {
      assert.deepEqual(sendAgentStart(root), []);
    });
  });
});

test('leaves context files unchanged when -nc is passed', () => {
  withTempDir((root) => {
    writeFileSync(join(root, 'CLAUDE.local.md'), 'local rules');
    withArgv(['-nc'], () => {
      assert.deepEqual(sendAgentStart(root), []);
    });
  });
});

test('adds CLAUDE.local.md when -nc appears after --', () => {
  withTempDir((root) => {
    writeFileSync(join(root, 'CLAUDE.local.md'), 'local rules');
    withArgv(['--', '-nc'], () => {
      assert.deepEqual(sendAgentStart(root), [
        { path: join(root, 'CLAUDE.local.md'), content: 'local rules' },
      ]);
    });
  });
});

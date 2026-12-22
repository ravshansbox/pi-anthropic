import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import extension from './index.ts';

type Handler = (event: unknown, ctx: unknown) => unknown;
type Block = { type: string; [key: string]: unknown };
type Message = { role: string; content: string | Block[]; [key: string]: unknown };

const api = 'anthropic-messages';

function startSession() {
  const handlers = new Map<string, Handler>();
  extension({
    on: (event: string, handler: Handler) => handlers.set(event, handler),
  } as unknown as ExtensionAPI);

  const stream = (data: unknown) => handlers.get('provider_stream_event')?.({ api, data }, {});
  return {
    receive(blocks: Block[]) {
      stream({ type: 'message_start', message: {} });
      for (const [index, { input, ...block }] of blocks.entries()) {
        stream({ type: 'content_block_start', index, content_block: { ...block, input: {} } });
        const json = JSON.stringify(input ?? {});
        for (const partial_json of [json.slice(0, 5), json.slice(5)]) {
          const delta = { type: 'input_json_delta', partial_json };
          stream({ type: 'content_block_delta', index, delta });
        }
        stream({ type: 'content_block_stop', index });
      }
      stream({ type: 'message_stop' });
    },
    send(messages: Message[]): Message[] {
      const event = { payload: { model: 'claude-opus-5-6', messages } };
      const result = handlers.get('before_provider_request')?.(event, { model: { api } });
      return (result as { messages: Message[] }).messages;
    },
  };
}

const webCall = (name = 'web_search', input: unknown = { query: 'pi' }): Block => ({
  type: 'server_tool_use',
  id: 'srvtoolu_1',
  name,
  input,
});
const webResult = { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [] };
const toolUse = { type: 'tool_use', id: 'toolu_1', name: 'bash', input: { command: 'ls' } };
const toolResult = { type: 'tool_result', tool_use_id: 'toolu_1', content: 'README.md' };
const effort = { role: 'system', content: [], output_config: { effort: 'high' } };
const steering = { role: 'user', content: [{ type: 'text', text: 'Use British spelling.' }] };

const history: Message[] = [
  { role: 'user', content: 'Search and list files.' },
  { role: 'assistant', content: [toolUse] },
  { role: 'user', content: [toolResult] },
];

test('leaves a deferred web call to the API when only tool results follow', () => {
  const session = startSession();
  session.receive([webCall(), toolUse]);
  const messages = [...history, effort];
  assert.deepEqual(session.send(messages), messages);
});

for (const [name, input] of [
  ['web_search', { query: 'pi' }],
  ['web_fetch', { url: 'https://example.com' }],
] as const) {
  test(`marks a deferred ${name} call as failed when text follows the tool results`, () => {
    const session = startSession();
    session.receive([webCall(name, input), toolUse]);
    const [prompt, assistant, results, ...rest] = session.send([...history, steering, effort]);

    assert.deepEqual(prompt, history[0]);
    assert.deepEqual(assistant?.content, [
      webCall(name, input),
      {
        type: `${name}_tool_result`,
        tool_use_id: 'srvtoolu_1',
        content: { type: `${name}_tool_result_error`, error_code: 'unavailable' },
      },
      toolUse,
    ]);
    assert.ok(Array.isArray(results?.content));
    assert.equal(results.content.length, 2);
    assert.deepEqual(results.content[0], toolResult);
    assert.match(String(results.content[1]?.['text']), new RegExp(`call ${name} again`));
    assert.deepEqual(rest, [steering, effort]);
  });
}

test('keeps the repaired history the same in later requests', () => {
  const session = startSession();
  session.receive([webCall(), toolUse]);
  const first = session.send([...history, steering]);
  assert.notDeepEqual(first, [...history, steering]);
  session.receive([{ type: 'text' }]);
  const reply = { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] };
  const next = { role: 'user', content: 'Thanks.' };
  assert.deepEqual(session.send([...history, steering, reply, next]), [...first, reply, next]);
});

test('ignores a web call that already has its result', () => {
  const session = startSession();
  session.receive([webCall(), webResult, toolUse]);
  const messages = [...history, steering];
  assert.deepEqual(session.send(messages), messages);
});

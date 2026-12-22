import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { webFetchTool } from './web-fetch.ts';
import { webSearchTool } from './web-search.ts';

type Block = { type: string; id?: string; tool_use_id?: string };
export type Message = { role: string; content: string | Block[] };

type WebCall = { index: number; id: string; name: string; json: string };
type Reply = { webCalls: WebCall[]; toolUseId?: string };
type Repair = { blocks: Block[]; note: Block };

type StreamEvent =
  | { type: 'message_start' | 'message_stop' }
  | { type: 'content_block_start'; index: number; content_block: Block & { name?: string } }
  | { type: 'content_block_delta'; index: number; delta: { type: string; partial_json?: string } };

const webToolNames = new Set([webSearchTool.name, webFetchTool.name]);

function createRepair(webCalls: WebCall[]): Repair {
  const names = [...new Set(webCalls.map((call) => call.name))].join(' and ');
  return {
    blocks: webCalls.flatMap(({ id, name, json }) => [
      { type: 'server_tool_use', id, name, input: JSON.parse(json || '{}') },
      {
        type: `${name}_tool_result`,
        tool_use_id: id,
        content: { type: `${name}_tool_result_error`, error_code: 'unavailable' },
      },
    ]),
    // Claude reads the error alone as "do not call this again".
    note: {
      type: 'text',
      text: `[pi-anthropic automated note, not a user request] The ${names} call made together with the tool call above was never run, because pi had to send other content first. This is not an outage. If you still need it, call ${names} again, in a response without other tool calls.`,
    } as Block,
  };
}

function hasContentAfterResults(messages: Message[], toolUseId: string): boolean {
  const start = messages.findIndex(
    ({ content }) =>
      Array.isArray(content) &&
      content.some((block) => block.type === 'tool_result' && block.tool_use_id === toolUseId),
  );
  if (start === -1) return false;
  return messages
    .slice(start)
    .some(({ content }) =>
      typeof content === 'string'
        ? content !== ''
        : content.some((block) => block.type !== 'tool_result'),
    );
}

function applyRepairs(message: Message, repairs: Map<string, Repair>): Message {
  if (!Array.isArray(message.content)) return message;
  const notes: Block[] = [];
  const content = message.content.flatMap((block) => {
    if (block.type === 'tool_use') return [...(repairs.get(block.id ?? '')?.blocks ?? []), block];
    if (block.type === 'tool_result') {
      const repair = repairs.get(block.tool_use_id ?? '');
      if (repair) notes.push(repair.note);
    }
    return [block];
  });
  return { ...message, content: [...content, ...notes] };
}

/**
 * When Claude calls a web tool in parallel with a client tool, the API defers the web call until it
 * gets a message with nothing but tool results. Pi drops the deferred call from its history, but the
 * API keeps it in the message thread, so any text after the tool results fails with "`web_search`
 * tool use ... was found without a corresponding `web_search_tool_result` block".
 *
 * For such requests, the returned function puts the deferred call back with an error result. The
 * changed history also makes pi start a new message thread.
 */
export default function deferredWebCalls(pi: ExtensionAPI): (messages: Message[]) => Message[] {
  let reply: Reply = { webCalls: [] };
  let deferred: Reply | undefined;
  // Keyed by the client tool call. Kept for later requests so that the history stays the same.
  const repairs = new Map<string, Repair>();

  pi.on('provider_stream_event', (event) => {
    if (event.api !== 'anthropic-messages') return;
    const data = event.data as StreamEvent;
    if (data.type === 'message_start') {
      reply = { webCalls: [] };
    } else if (data.type === 'content_block_start') {
      const { type, id, name, tool_use_id } = data.content_block;
      if (type === 'server_tool_use' && id && name && webToolNames.has(name)) {
        reply.webCalls.push({ index: data.index, id, name, json: '' });
      } else if (type === 'tool_use' && id) {
        reply.toolUseId ??= id;
      } else if (tool_use_id) {
        reply.webCalls = reply.webCalls.filter((call) => call.id !== tool_use_id);
      }
    } else if (data.type === 'content_block_delta') {
      const call = reply.webCalls.find(({ index }) => index === data.index);
      if (call) call.json += data.delta.partial_json ?? '';
    } else if (data.type === 'message_stop') {
      deferred = reply.webCalls.length > 0 ? reply : undefined;
    }
  });

  return (messages) => {
    if (deferred?.toolUseId && hasContentAfterResults(messages, deferred.toolUseId)) {
      repairs.set(deferred.toolUseId, createRepair(deferred.webCalls));
      deferred = undefined;
    }
    if (repairs.size === 0) return messages;
    return messages.map((message) => applyRepairs(message, repairs));
  };
}

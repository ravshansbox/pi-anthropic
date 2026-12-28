import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { webFetchTool } from './web-fetch.ts';
import { webSearchTool } from './web-search.ts';

type AnthropicTool = { name: string; type?: string };

type ContextFile = { path: string; content: string };

type AnthropicPayload = {
  model?: string;
  tools?: AnthropicTool[];
};

const webTools: AnthropicTool[] = [webSearchTool, webFetchTool];
const localContextFilename = 'CLAUDE.local.md';

function addWebTools(tools: AnthropicTool[] = []): AnthropicTool[] {
  const names = new Set(tools.map((tool) => tool.name));
  return [...tools, ...webTools.filter((tool) => !names.has(tool.name))];
}

function contextFilesDisabled(args: readonly string[]): boolean {
  for (const arg of args) {
    if (arg === '--') return false;
    if (arg === '--no-context-files' || arg === '-nc') return true;
  }
  return false;
}

function ancestorDirectories(cwd: string): string[] {
  const directories: string[] = [];
  let current = cwd;
  while (true) {
    directories.unshift(current);
    const parent = dirname(current);
    if (parent === current) return directories;
    current = parent;
  }
}

function readLocalContextFile(directory: string): ContextFile | undefined {
  const path = join(directory, localContextFilename);
  try {
    if (!statSync(path).isFile()) return undefined;
    return { path, content: readFileSync(path, 'utf-8') };
  } catch {
    return undefined;
  }
}

function addLocalContextFiles(contextFiles: ContextFile[], directories: string[]): ContextFile[] {
  const existingPaths = new Set(contextFiles.map((file) => file.path));
  const localFiles = directories
    .map(readLocalContextFile)
    .filter((file): file is ContextFile => file !== undefined && !existingPaths.has(file.path));
  if (localFiles.length === 0) return contextFiles;

  const localByDirectory = new Map(localFiles.map((file) => [dirname(file.path), file]));
  const ancestorSet = new Set(directories);
  const filesByDirectory = new Map<string, ContextFile[]>();
  const otherFiles: ContextFile[] = [];
  for (const file of contextFiles) {
    const directory = dirname(file.path);
    if (!ancestorSet.has(directory)) {
      otherFiles.push(file);
      continue;
    }
    const files = filesByDirectory.get(directory) ?? [];
    files.push(file);
    filesByDirectory.set(directory, files);
  }

  const merged = [...otherFiles];
  for (const directory of directories) {
    merged.push(...(filesByDirectory.get(directory) ?? []));
    const localFile = localByDirectory.get(directory);
    if (localFile) merged.push(localFile);
  }
  return merged;
}

export default function (pi: ExtensionAPI) {
  pi.on('before_provider_request', (event, ctx) => {
    if (ctx.model?.api !== 'anthropic-messages') return;
    const payload = event.payload as AnthropicPayload;
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.model !== 'string') return;
    if (!payload.model.startsWith('claude-')) return;

    return {
      ...payload,
      tools: addWebTools(payload.tools),
    };
  });

  pi.on('before_agent_start', (event) => {
    if (contextFilesDisabled(process.argv.slice(2))) return;
    const options = event.systemPromptOptions;
    options.contextFiles = addLocalContextFiles(
      options.contextFiles,
      ancestorDirectories(options.cwd),
    );
  });
}

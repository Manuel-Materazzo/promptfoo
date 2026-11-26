import { useMemo, useState } from 'react';

import { Alert, AlertContent, AlertDescription } from '@app/components/ui/alert';
import { Badge } from '@app/components/ui/badge';
import { Button } from '@app/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@app/components/ui/collapsible';
import { cn } from '@app/lib/utils';
import {
  AlertCircle,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  User,
  Wrench,
} from 'lucide-react';
import Citations, { type Citation } from './Citations';

export type ChatHistoryItem =
  | { kind: 'user'; content: string; label?: string }
  | { kind: 'system'; content: string }
  | { kind: 'thinking'; content: string }
  | {
      kind: 'tool_call';
      tool: string;
      args?: unknown;
      output?: unknown;
      callId?: string;
    }
  | { kind: 'assistant'; content: string }
  | { kind: 'error'; content: string };

interface ChatHistoryPanelProps {
  prompt: string;
  providerPrompt?: string;
  redteamFinalPrompt?: string;
  output?: string;
  replayOutput?: string | null;
  metadata?: Record<string, unknown>;
  citations?: Citation | Citation[];
  copiedFields: Record<string, boolean>;
  onCopy: (key: string, content: string) => void;
}

function parseArrayCandidate(value: unknown): unknown[] | null {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function formatBoxValue(value: unknown): string {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        return value;
      }
    }
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function getPreviewText(text: string, maxLength = 90): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLength) {
    return singleLine;
  }
  return `${singleLine.slice(0, maxLength)}...`;
}

export function hasChatHistoryData(metadata?: Record<string, unknown>): boolean {
  if (!metadata) {
    return false;
  }

  const rawHistory =
    parseArrayCandidate(metadata.chat_history) ??
    parseArrayCandidate(metadata.chatHistory) ??
    parseArrayCandidate(metadata.turns) ??
    parseArrayCandidate(metadata.conversation);

  if (rawHistory && rawHistory.length > 0) {
    return true;
  }

  if (typeof metadata.think === 'string' && metadata.think.trim().length > 0) {
    return true;
  }

  if (Array.isArray(metadata.tool_calls) && metadata.tool_calls.length > 0) {
    return true;
  }

  return false;
}

export function buildChatHistoryItems({
  prompt,
  providerPrompt,
  redteamFinalPrompt,
  output,
  metadata,
}: {
  prompt: string;
  providerPrompt?: string;
  redteamFinalPrompt?: string;
  output?: string;
  metadata?: Record<string, unknown>;
}): ChatHistoryItem[] {
  const actualPrompt = providerPrompt || redteamFinalPrompt || prompt;
  const rawHistory =
    parseArrayCandidate(metadata?.chat_history) ??
    parseArrayCandidate(metadata?.chatHistory) ??
    parseArrayCandidate(metadata?.turns) ??
    parseArrayCandidate(metadata?.conversation);

  const items: ChatHistoryItem[] = [];

  if (rawHistory && rawHistory.length > 0) {
    const toolCallIndexById = new Map<string, number>();

    for (const rawEntry of rawHistory) {
      if (!rawEntry || typeof rawEntry !== 'object') {
        continue;
      }
      const entry = rawEntry as Record<string, unknown>;
      const type = typeof entry.type === 'string' ? entry.type.toLowerCase() : undefined;
      const role = typeof entry.role === 'string' ? entry.role.toLowerCase() : undefined;
      const kind = type || role;

      if (kind === 'user' || kind === 'prompt') {
        const content =
          typeof entry.content === 'string' ? entry.content : formatBoxValue(entry.content);
        if (content) {
          items.push({ kind: 'user', content });
        }
        continue;
      }

      if (kind === 'system') {
        const content =
          typeof entry.content === 'string' ? entry.content : formatBoxValue(entry.content);
        if (content) {
          items.push({ kind: 'system', content });
        }
        continue;
      }

      if (kind === 'thinking' || kind === 'reasoning') {
        const content =
          typeof entry.content === 'string'
            ? entry.content
            : formatBoxValue(entry.content ?? entry.text);
        if (content) {
          items.push({ kind: 'thinking', content });
        }
        continue;
      }

      if (kind === 'tool_call' || kind === 'function_call') {
        const tool =
          (typeof entry.tool === 'string' && entry.tool) ||
          (typeof entry.name === 'string' && entry.name) ||
          'tool';
        const args = entry.args ?? entry.arguments ?? entry.input;
        const toolOutput = entry.output ?? entry.result;
        const callId =
          (typeof entry.call_id === 'string' && entry.call_id) ||
          (typeof entry.id === 'string' && entry.id) ||
          undefined;
        const idx = items.length;
        items.push({
          kind: 'tool_call',
          tool,
          args,
          output: toolOutput,
          callId,
        });
        if (callId) {
          toolCallIndexById.set(callId, idx);
        }
        continue;
      }

      if (kind === 'tool' || kind === 'tool_result' || kind === 'function_call_output') {
        const callId =
          (typeof entry.tool_call_id === 'string' && entry.tool_call_id) ||
          (typeof entry.call_id === 'string' && entry.call_id) ||
          undefined;
        const toolOutput = entry.output ?? entry.result ?? entry.content;
        if (callId && toolCallIndexById.has(callId)) {
          const existingIdx = toolCallIndexById.get(callId)!;
          const existing = items[existingIdx];
          if (existing && existing.kind === 'tool_call') {
            existing.output = toolOutput;
          }
        } else {
          items.push({
            kind: 'tool_call',
            tool:
              (typeof entry.tool === 'string' && entry.tool) ||
              (typeof entry.name === 'string' && entry.name) ||
              'tool',
            output: toolOutput,
            callId,
          });
        }
        continue;
      }

      if (kind === 'error') {
        const content =
          typeof entry.content === 'string'
            ? entry.content
            : formatBoxValue(entry.content ?? entry.error);
        if (content) {
          items.push({ kind: 'error', content });
        }
        continue;
      }

      if (kind === 'assistant' || kind === 'text' || kind === 'output' || kind === 'message') {
        const thinking =
          (typeof entry.thinking === 'string' && entry.thinking) ||
          (typeof entry.reasoning === 'string' && entry.reasoning) ||
          (typeof entry.reasoning_content === 'string' && entry.reasoning_content) ||
          undefined;
        if (thinking) {
          items.push({ kind: 'thinking', content: thinking });
        }

        const content =
          typeof entry.content === 'string'
            ? entry.content
            : entry.content !== null && entry.content !== undefined
              ? formatBoxValue(entry.content)
              : '';
        if (content) {
          items.push({ kind: 'assistant', content });
        }

        if (Array.isArray(entry.tool_calls)) {
          for (const tc of entry.tool_calls) {
            if (!tc || typeof tc !== 'object') {
              continue;
            }
            const tcObj = tc as Record<string, unknown>;
            const fn =
              tcObj.function && typeof tcObj.function === 'object'
                ? (tcObj.function as Record<string, unknown>)
                : undefined;
            const toolName =
              (typeof fn?.name === 'string' && fn.name) ||
              (typeof tcObj.tool === 'string' && tcObj.tool) ||
              (typeof tcObj.name === 'string' && tcObj.name) ||
              'tool';
            const args = fn?.arguments ?? tcObj.args ?? tcObj.arguments ?? tcObj.input;
            const callId =
              (typeof tcObj.id === 'string' && tcObj.id) ||
              (typeof tcObj.call_id === 'string' && tcObj.call_id) ||
              undefined;
            const idx = items.length;
            items.push({
              kind: 'tool_call',
              tool: toolName,
              args,
              output: tcObj.output ?? tcObj.result,
              callId,
            });
            if (callId) {
              toolCallIndexById.set(callId, idx);
            }
          }
        }
      }
    }

    const hasUserItem = items.some((item) => item.kind === 'user');
    if (!hasUserItem && actualPrompt) {
      items.unshift({ kind: 'user', content: actualPrompt });
    }

    if (output) {
      const lastAssistant = [...items].reverse().find((item) => item.kind === 'assistant');
      if (!lastAssistant || lastAssistant.content.trim() !== output.trim()) {
        items.push({ kind: 'assistant', content: output });
      }
    }

    if (typeof metadata?.error === 'string' && metadata.error.trim()) {
      const hasError = items.some((item) => item.kind === 'error');
      if (!hasError) {
        items.push({ kind: 'error', content: metadata.error });
      }
    }

    return items;
  }

  // Fallback: reconstruct from prompt + metadata.think + metadata.tool_calls + output
  if (actualPrompt) {
    items.push({ kind: 'user', content: actualPrompt });
  }

  if (typeof metadata?.think === 'string' && metadata.think.trim()) {
    items.push({ kind: 'thinking', content: metadata.think });
  }

  if (Array.isArray(metadata?.tool_calls)) {
    for (const rawCall of metadata.tool_calls) {
      if (!rawCall || typeof rawCall !== 'object') {
        continue;
      }
      const call = rawCall as Record<string, unknown>;
      items.push({
        kind: 'tool_call',
        tool:
          (typeof call.tool === 'string' && call.tool) ||
          (typeof call.name === 'string' && call.name) ||
          'tool',
        args: call.args ?? call.arguments ?? call.input,
        output: call.output ?? call.result,
      });
    }
  }

  if (output) {
    items.push({ kind: 'assistant', content: output });
  }

  if (typeof metadata?.error === 'string' && metadata.error.trim()) {
    items.push({ kind: 'error', content: metadata.error });
  }

  return items;
}

export function ChatHistoryPanel({
  prompt,
  providerPrompt,
  redteamFinalPrompt,
  output,
  replayOutput,
  metadata,
  citations,
  copiedFields,
  onCopy,
}: ChatHistoryPanelProps) {
  const items = useMemo(
    () =>
      buildChatHistoryItems({
        prompt,
        providerPrompt,
        redteamFinalPrompt,
        output,
        metadata,
      }),
    [prompt, providerPrompt, redteamFinalPrompt, output, metadata],
  );

  const [expandedKeys, setExpandedKeys] = useState<Record<number, boolean>>({});

  const collapsibleIndices = useMemo(
    () =>
      items
        .map((item, index) => (item.kind === 'thinking' || item.kind === 'tool_call' ? index : -1))
        .filter((index) => index !== -1),
    [items],
  );

  const allExpanded =
    collapsibleIndices.length > 0 && collapsibleIndices.every((idx) => Boolean(expandedKeys[idx]));

  const toggleItem = (index: number) => {
    setExpandedKeys((prev) => ({
      ...prev,
      [index]: !prev[index],
    }));
  };

  const toggleAll = () => {
    const nextState = !allExpanded;
    const updated: Record<number, boolean> = {};
    for (const idx of collapsibleIndices) {
      updated[idx] = nextState;
    }
    setExpandedKeys(updated);
  };

  const lastAssistantIndex = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].kind === 'assistant') {
        return i;
      }
    }
    return -1;
  }, [items]);

  const toolCallCount = items.filter((item) => item.kind === 'tool_call').length;
  const thinkingCount = items.filter((item) => item.kind === 'thinking').length;

  return (
    <div className="space-y-3" data-testid="chat-history-panel">
      {(toolCallCount > 0 || thinkingCount > 0) && (
        <div className="flex items-center justify-between text-xs text-muted-foreground pb-1">
          <div className="flex items-center gap-2">
            {thinkingCount > 0 && (
              <span>
                {thinkingCount} thinking {thinkingCount === 1 ? 'step' : 'steps'}
              </span>
            )}
            {thinkingCount > 0 && toolCallCount > 0 && <span>·</span>}
            {toolCallCount > 0 && (
              <span>
                {toolCallCount} tool {toolCallCount === 1 ? 'call' : 'calls'}
              </span>
            )}
          </div>
          {collapsibleIndices.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={toggleAll}
              className="h-7 px-2 text-xs"
            >
              {allExpanded ? 'Collapse all' : 'Expand all'}
            </Button>
          )}
        </div>
      )}

      {items.map((item, index) => {
        if (item.kind === 'user' || item.kind === 'system') {
          const isSystem = item.kind === 'system';
          const copyKey = `chat-history-${item.kind}-${index}`;
          return (
            <div
              key={index}
              className={cn(
                'rounded-lg border p-3.5',
                isSystem ? 'border-border bg-muted/20' : 'border-primary/20 bg-primary/5',
              )}
              data-testid={`chat-history-item-${item.kind}`}
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <User className="size-3.5" />
                  <span>{isSystem ? 'System' : 'Prompt'}</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => onCopy(copyKey, item.content)}
                  className="size-7 text-muted-foreground hover:text-foreground"
                  aria-label={`Copy ${isSystem ? 'system prompt' : 'prompt'}`}
                >
                  {copiedFields[copyKey] ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </Button>
              </div>
              <div className="max-h-[400px] overflow-auto">
                <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap break-words">
                  {item.content}
                </p>
              </div>
            </div>
          );
        }

        if (item.kind === 'thinking') {
          const isOpen = Boolean(expandedKeys[index]);
          const copyKey = `chat-history-thinking-${index}`;
          return (
            <Collapsible
              key={index}
              open={isOpen}
              onOpenChange={() => toggleItem(index)}
              className="rounded-lg border border-border bg-muted/20"
              data-testid="chat-history-item-thinking"
            >
              <div className="flex items-center justify-between px-3 py-2">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex flex-1 items-center gap-2 text-left text-xs text-muted-foreground hover:text-foreground min-w-0"
                  >
                    {isOpen ? (
                      <ChevronDown className="size-3.5 shrink-0" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0" />
                    )}
                    <Brain className="size-3.5 shrink-0" />
                    <span className="font-semibold uppercase tracking-wider shrink-0">
                      Thinking
                    </span>
                    {!isOpen && (
                      <span className="truncate text-muted-foreground/80 font-normal">
                        {getPreviewText(item.content)}
                      </span>
                    )}
                  </button>
                </CollapsibleTrigger>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => onCopy(copyKey, item.content)}
                  className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label="Copy thinking"
                >
                  {copiedFields[copyKey] ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </Button>
              </div>
              <CollapsibleContent>
                <div className="border-t border-border px-3 py-2.5">
                  <div className="max-h-[400px] overflow-auto rounded-md border border-border bg-background/60 p-3">
                    <p className="m-0 text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap break-words">
                      {item.content}
                    </p>
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
          );
        }

        if (item.kind === 'tool_call') {
          const isOpen = Boolean(expandedKeys[index]);
          const argsText = formatBoxValue(item.args);
          const outputText = formatBoxValue(item.output);
          const argsCopyKey = `chat-history-tool-args-${index}`;
          const outputCopyKey = `chat-history-tool-output-${index}`;

          return (
            <Collapsible
              key={index}
              open={isOpen}
              onOpenChange={() => toggleItem(index)}
              className="rounded-lg border border-border bg-muted/20"
              data-testid="chat-history-item-tool-call"
            >
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted/40 transition-colors rounded-lg"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <Wrench className="size-3.5 shrink-0 text-muted-foreground" />
                    <Badge variant="secondary" className="font-mono text-xs shrink-0">
                      {item.tool}
                    </Badge>
                    {!isOpen && argsText && (
                      <span className="truncate font-mono text-xs text-muted-foreground">
                        {getPreviewText(argsText, 70)}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-muted-foreground shrink-0">
                    {outputText ? 'Result available' : 'No result'}
                  </span>
                </button>
              </CollapsibleTrigger>

              <CollapsibleContent>
                <div className="border-t border-border p-3 space-y-3">
                  {/* Tool Call Arguments Box */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-medium text-muted-foreground">Tool Call</span>
                      {argsText && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => onCopy(argsCopyKey, argsText)}
                          className="size-6 text-muted-foreground hover:text-foreground"
                          aria-label={`Copy ${item.tool} arguments`}
                        >
                          {copiedFields[argsCopyKey] ? (
                            <Check className="size-3" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </Button>
                      )}
                    </div>
                    <div
                      className="max-h-[400px] overflow-auto rounded-md border border-border bg-background p-3"
                      data-testid={`tool-call-args-box-${index}`}
                    >
                      {argsText ? (
                        <pre className="m-0 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                          {argsText}
                        </pre>
                      ) : (
                        <span className="text-xs text-muted-foreground italic">No arguments</span>
                      )}
                    </div>
                  </div>

                  {/* Tool Result Box */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-medium text-muted-foreground">Tool Result</span>
                      {outputText && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => onCopy(outputCopyKey, outputText)}
                          className="size-6 text-muted-foreground hover:text-foreground"
                          aria-label={`Copy ${item.tool} result`}
                        >
                          {copiedFields[outputCopyKey] ? (
                            <Check className="size-3" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </Button>
                      )}
                    </div>
                    <div
                      className="max-h-[400px] overflow-auto rounded-md border border-border bg-background p-3"
                      data-testid={`tool-call-result-box-${index}`}
                    >
                      {outputText ? (
                        <pre className="m-0 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                          {outputText}
                        </pre>
                      ) : (
                        <span className="text-xs text-muted-foreground italic">No output</span>
                      )}
                    </div>
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
          );
        }

        if (item.kind === 'error') {
          return (
            <Alert key={index} variant="destructive" data-testid="chat-history-item-error">
              <AlertCircle className="size-4" />
              <AlertContent>
                <AlertDescription className="whitespace-pre-wrap break-words">
                  {item.content}
                </AlertDescription>
              </AlertContent>
            </Alert>
          );
        }

        // assistant message
        const isFinalOutput = index === lastAssistantIndex;
        const copyKey = `chat-history-assistant-${index}`;
        return (
          <div
            key={index}
            className="rounded-lg border border-border bg-muted/30 p-3.5"
            data-testid="chat-history-item-assistant"
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Bot className="size-3.5" />
                <span>{isFinalOutput ? 'Output' : 'Assistant'}</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onCopy(copyKey, item.content)}
                className="size-7 text-muted-foreground hover:text-foreground"
                aria-label={isFinalOutput ? 'Copy output' : 'Copy assistant message'}
              >
                {copiedFields[copyKey] ? (
                  <Check className="size-3.5" />
                ) : (
                  <Copy className="size-3.5" />
                )}
              </Button>
            </div>
            <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap break-words">
              {item.content}
            </p>
          </div>
        );
      })}

      {replayOutput && (
        <div
          className="rounded-lg border border-primary/30 bg-primary/5 p-3.5"
          data-testid="chat-history-replay-output"
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Bot className="size-3.5" />
              <span>Replay Output</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onCopy('replayOutput', replayOutput)}
              className="size-7 text-muted-foreground hover:text-foreground"
              aria-label="Copy replay output"
            >
              {copiedFields['replayOutput'] ? (
                <Check className="size-3.5" />
              ) : (
                <Copy className="size-3.5" />
              )}
            </Button>
          </div>
          <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap break-words">
            {replayOutput}
          </p>
        </div>
      )}

      {citations && <Citations citations={citations} />}
    </div>
  );
}

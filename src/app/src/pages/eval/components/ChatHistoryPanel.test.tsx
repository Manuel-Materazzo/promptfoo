import { renderWithProviders } from '@app/utils/testutils';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildChatHistoryItems, ChatHistoryPanel, hasChatHistoryData } from './ChatHistoryPanel';
import EvalOutputPromptDialog from './EvalOutputPromptDialog';

describe('ChatHistoryPanel', () => {
  describe('hasChatHistoryData', () => {
    it('returns false when metadata is missing or has no chat history fields', () => {
      expect(hasChatHistoryData(undefined)).toBe(false);
      expect(hasChatHistoryData({})).toBe(false);
      expect(hasChatHistoryData({ model: 'gpt-4', think: '   ', tool_calls: [] })).toBe(false);
    });

    it('returns true when chat_history, think, or tool_calls is present', () => {
      expect(hasChatHistoryData({ chat_history: [{ type: 'user', content: 'hi' }] })).toBe(true);
      expect(hasChatHistoryData({ think: 'reasoning...' })).toBe(true);
      expect(
        hasChatHistoryData({
          tool_calls: [{ tool: 'web_search', args: { query: 'test' }, output: 'res' }],
        }),
      ).toBe(true);
    });
  });

  describe('buildChatHistoryItems', () => {
    it('preserves chronological order from metadata.chat_history', () => {
      const items = buildChatHistoryItems({
        prompt: 'What is the weather?',
        output: 'It is sunny.',
        metadata: {
          chat_history: [
            { type: 'user', content: 'What is the weather?' },
            { type: 'thinking', content: 'I should search for the weather.' },
            {
              type: 'tool_call',
              tool: 'web_search',
              args: { query: 'weather today' },
              output: 'Sunny, 22C',
            },
            { type: 'assistant', content: 'Let me double check.' },
            { type: 'thinking', content: 'Confirmed sunny.' },
            { type: 'assistant', content: 'It is sunny.' },
          ],
        },
      });

      expect(items.map((i) => i.kind)).toEqual([
        'user',
        'thinking',
        'tool_call',
        'assistant',
        'thinking',
        'assistant',
      ]);
      expect(items[2]).toMatchObject({
        kind: 'tool_call',
        tool: 'web_search',
        args: { query: 'weather today' },
        output: 'Sunny, 22C',
      });
    });

    it('matches OpenAI-style tool_calls with tool role messages by id', () => {
      const items = buildChatHistoryItems({
        prompt: 'Search docs',
        output: 'Done',
        metadata: {
          chat_history: [
            {
              role: 'assistant',
              thinking: 'Need to search',
              content: 'Searching...',
              tool_calls: [
                {
                  id: 'call_1',
                  function: { name: 'fetch', arguments: '{"url":"https://example.com"}' },
                },
              ],
            },
            {
              role: 'tool',
              tool_call_id: 'call_1',
              content: 'Example Domain',
            },
          ],
        },
      });

      expect(items.map((i) => i.kind)).toEqual([
        'user',
        'thinking',
        'assistant',
        'tool_call',
        'assistant',
      ]);
      expect(items[3]).toMatchObject({
        kind: 'tool_call',
        tool: 'fetch',
        args: '{"url":"https://example.com"}',
        output: 'Example Domain',
      });
    });

    it('falls back to metadata.think and metadata.tool_calls when chat_history is absent', () => {
      const items = buildChatHistoryItems({
        prompt: 'Find info',
        output: 'Final answer',
        metadata: {
          think: 'Step 1 reasoning',
          tool_calls: [{ tool: 'web_search', args: { query: 'abc' }, output: 'results' }],
        },
      });

      expect(items.map((i) => i.kind)).toEqual(['user', 'thinking', 'tool_call', 'assistant']);
    });
  });

  describe('rendering', () => {
    it('renders chronological turns and tool call/result in separate 400px scrollable boxes inside an accordion', async () => {
      const user = userEvent.setup();
      const onCopy = vi.fn();

      renderWithProviders(
        <ChatHistoryPanel
          prompt="User question"
          output="Final AI answer"
          copiedFields={{}}
          onCopy={onCopy}
          metadata={{
            chat_history: [
              { type: 'user', content: 'User question' },
              { type: 'thinking', content: 'First thought' },
              {
                type: 'tool_call',
                tool: 'web_search',
                args: { query: 'test query' },
                output: 'https://example.com: snippet',
              },
              { type: 'assistant', content: 'Intermediate AI text' },
              { type: 'thinking', content: 'Second thought' },
              { type: 'assistant', content: 'Final AI answer' },
            ],
          }}
        />,
      );

      expect(screen.getByText('User question')).toBeInTheDocument();
      expect(screen.getByText('Intermediate AI text')).toBeInTheDocument();
      expect(screen.getByText('Final AI answer')).toBeInTheDocument();
      expect(screen.getByText('Assistant')).toBeInTheDocument();
      expect(screen.getByText('Output')).toBeInTheDocument();

      // Tool call accordion is collapsed initially
      expect(screen.queryByTestId('tool-call-args-box-2')).not.toBeInTheDocument();

      // Open the tool call accordion
      await user.click(screen.getByText('web_search'));

      const argsBox = screen.getByTestId('tool-call-args-box-2');
      const resultBox = screen.getByTestId('tool-call-result-box-2');

      expect(argsBox).toHaveClass('max-h-[400px]', 'overflow-auto');
      expect(resultBox).toHaveClass('max-h-[400px]', 'overflow-auto');
      expect(argsBox).toHaveTextContent('"query": "test query"');
      expect(resultBox).toHaveTextContent('https://example.com: snippet');

      // Expand all opens thinking blocks too
      await user.click(screen.getByRole('button', { name: 'Expand all' }));
      expect(screen.getByText('First thought')).toBeInTheDocument();
      expect(screen.getByText('Second thought')).toBeInTheDocument();
    });
  });

  describe('EvalOutputPromptDialog integration', () => {
    it('defaults to Chat History when metadata has chat_history and allows switching to Raw', async () => {
      const user = userEvent.setup();

      renderWithProviders(
        <EvalOutputPromptDialog
          open
          onClose={vi.fn()}
          prompt="What is Promptfoo?"
          output="An LLM eval framework."
          metadata={{
            chat_history: [
              { type: 'user', content: 'What is Promptfoo?' },
              { type: 'thinking', content: 'Let me search.' },
              {
                type: 'tool_call',
                tool: 'web_search',
                args: { query: 'promptfoo' },
                output: 'Promptfoo docs',
              },
              { type: 'assistant', content: 'An LLM eval framework.' },
            ],
          }}
        />,
      );

      expect(screen.getByTestId('chat-history-panel')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Chat History' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Raw' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Raw' }));
      expect(screen.queryByTestId('chat-history-panel')).not.toBeInTheDocument();
      expect(screen.getByText('Original Output')).toBeInTheDocument();
    });
  });
});

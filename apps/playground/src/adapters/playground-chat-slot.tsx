// +chat's slot. The chat is a lazy chunk (ADR-0427) with no latency bound (on CI's dev server a
// ~45-module import chain, 4.9 s): the click opens the panel at once, `loading` until the chunk
// arrives, and a chunk that fails to load is named there — never a click answered by nothing.
import { type JSX, Suspense, lazy } from 'solid-js';
import type { AiChatPanel as LoadedPanel } from '../ai/AiChatPanel.tsx';
import './playground-chat-slot.css';

type ChatPanelProps = Parameters<typeof LoadedPanel>[0];

const AiChatPanel = lazy(() =>
  import('../ai/AiChatPanel.tsx').then(
    (module) => ({ default: module.AiChatPanel }),
    // kept as the module's answer, as a loaded chunk would be: reopening shows it again
    (error: unknown) => ({
      default: (props: ChatPanelProps) => (
        <ChatShell status="load-failed" onClose={props.onClose}>
          <p class="rf-ai__error" role="alert">
            Chat failed to load: {error instanceof Error ? error.message : String(error)}. Reload
            the page to retry.
          </p>
        </ChatShell>
      ),
    }),
  ),
);

function ChatShell(props: {
  status: 'loading' | 'load-failed';
  onClose: () => void;
  children?: JSX.Element;
}) {
  return (
    <section
      class="rf-ai rf-card"
      data-testid="ai-panel"
      data-status={props.status}
      aria-busy={props.status === 'loading' ? 'true' : undefined}
      aria-label="AI agent chat"
    >
      <header class="rf-ai__head">
        <div>
          <strong>Chat</strong>
          <span class="rf-ai__status" data-testid="ai-status">
            {props.status === 'loading' ? 'loading…' : 'failed to load'}
          </span>
        </div>
        <button
          type="button"
          class="rf-btn rf-btn--ghost"
          aria-label="Close chat"
          title="Close chat"
          onClick={props.onClose}
        >
          ×
        </button>
      </header>
      {props.children}
    </section>
  );
}

export function ChatPanelSlot(props: ChatPanelProps) {
  return (
    <Suspense
      fallback={
        <ChatShell status="loading" onClose={props.onClose}>
          <p class="rf-ai__notice">Loading chat…</p>
        </ChatShell>
      }
    >
      <AiChatPanel {...props} />
    </Suspense>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { BookOpen, Copy, Loader, MessageCircle, Minimize2, Send, Sparkles, Wand2, X } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import RookCreateStudio from '@/components/gm/RookCreateStudio';
import {
  buildRookSystemContext,
  extractCampaignIdFromPath,
  getRookMicroSuggestions,
  getRookPageMeta,
  getRookPagePlaybook,
  getRookStarterPrompts,
} from '@/data/rookAssistantKnowledge';
import {
  extractCharacterIdFromPath,
  fetchCampaignContext,
  getAssistantPathname,
  getRookContextNote,
  isPlayerFacingCampaignPath,
  summarizeCharacterForRook,
} from '@/data/rookContextHydration';
import '@/styles/rookAssistant.css';

function copyToClipboard(text) {
  if (typeof navigator === 'undefined' || !navigator.clipboard || !text) return;
  navigator.clipboard.writeText(text).catch(() => {});
}

export default function RookGlobalAssistant() {
  const location = useLocation();
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState(null);
  const [pageDataContext, setPageDataContext] = useState('');
  const [assistantMode, setAssistantMode] = useState('chat');
  const inputRef = useRef(null);
  const scrollRef = useRef(null);

  const pathname = location.pathname;
  const assistantPathname = useMemo(() => getAssistantPathname(pathname), [pathname]);
  const characterId = useMemo(() => extractCharacterIdFromPath(pathname), [pathname]);
  const pageMeta = useMemo(() => getRookPageMeta(assistantPathname), [assistantPathname]);
  const starters = useMemo(() => getRookStarterPrompts(assistantPathname), [assistantPathname]);
  const playbook = useMemo(() => getRookPagePlaybook(assistantPathname), [assistantPathname]);
  const chips = useMemo(() => getRookMicroSuggestions(assistantPathname), [assistantPathname]);
  const campaignId = useMemo(() => extractCampaignIdFromPath(pathname), [pathname]);
  const playerFacingCampaign = useMemo(() => isPlayerFacingCampaignPath(pathname, assistantPathname), [pathname, assistantPathname]);
  const contextNote = getRookContextNote({ characterId, campaignId, pageDataContext, playerFacingCampaign });
  const systemContext = useMemo(() => buildRookSystemContext(assistantPathname, pageDataContext), [assistantPathname, pageDataContext]);
  const canCreate = Boolean(campaignId && (
    pathname.startsWith('/campaign/') || pathname.startsWith('/gm-screen') || pathname.startsWith('/combat')
  ));

  useEffect(() => {
    let active = true;
    setPageDataContext('');

    // Rook is intentionally demand-loaded: campaign/character context is only
    // hydrated after the user opens the assistant, not on every route visit.
    if (!isOpen) {
      return () => {
        active = false;
      };
    }

    if (characterId) {
      apiClient.get(`/characters/${characterId}`)
        .then((response) => {
          if (active) setPageDataContext(summarizeCharacterForRook(response.data));
        })
        .catch(() => {
          if (active) setPageDataContext('CURRENT CHARACTER SHEET CONTEXT: Rook could not load this character sheet, so answer using only visible route context and the user request.');
        });
      return () => {
        active = false;
      };
    }

    if (campaignId) {
      fetchCampaignContext(apiClient, campaignId, playerFacingCampaign)
        .then((context) => {
          if (active && context) setPageDataContext(context);
        })
        .catch(() => {
          if (active) setPageDataContext('CURRENT CAMPAIGN CONTEXT: Rook could not load this campaign context, so answer using only route context and the user request.');
        });
      return () => {
        active = false;
      };
    }

    return () => {
      active = false;
    };
  }, [characterId, campaignId, isOpen, playerFacingCampaign]);

  useEffect(() => {
    const openRook = () => {
      setIsOpen(true);
      setIsMinimized(false);
    };
    window.addEventListener('rook-assistant-open', openRook);
    return () => window.removeEventListener('rook-assistant-open', openRook);
  }, []);

  useEffect(() => {
    if (!isOpen || isMinimized || assistantMode !== 'chat') return;
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 80);
    return () => clearTimeout(focusTimer);
  }, [assistantMode, isOpen, isMinimized, pathname]);

  useEffect(() => {
    if (assistantMode === 'chat') scrollRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [assistantMode, messages, loading]);

  useEffect(() => {
    setMessages([]);
    setInput('');
    setCopiedIndex(null);
    setAssistantMode('chat');
  }, [pathname]);

  useEffect(() => {
    if (!canCreate && assistantMode === 'create') setAssistantMode('chat');
  }, [assistantMode, canCreate]);

  const sendMessage = async (forcedText) => {
    const text = (forcedText || input).trim();
    if (!text || loading) return;

    setInput('');
    setCopiedIndex(null);
    setMessages((current) => [
      ...current,
      { role: 'user', content: text, timestamp: Date.now() },
    ]);
    setLoading(true);

    try {
      const response = await apiClient.post('/rook/chat', {
        message: text,
        campaign_id: campaignId,
        context: systemContext,
      });
      const reply = response.data?.response || response.data?.message || 'Rook did not return a response.';
      setMessages((current) => [
        ...current,
        { role: 'assistant', content: reply, timestamp: Date.now() },
      ]);
    } catch (error) {
      const detail = error?.formattedDetail || error?.response?.data?.detail || 'Rook is unavailable right now. Try again in a moment.';
      setMessages((current) => [
        ...current,
        { role: 'assistant', content: detail, timestamp: Date.now(), isError: true },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = (content, index) => {
    copyToClipboard(content);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 1200);
  };

  // Character sheets already expose Rook as a dedicated rail tab. Keeping a
  // second closed/minimised global launcher on top of that rail wastes scarce
  // phone space and was visibly covering the sheet. The full global assistant
  // can still be opened through the app's More menu/event when explicitly asked.
  if (characterId && (!isOpen || isMinimized)) return null;

  if (!isOpen) {
    return (
      <button
        type="button"
        className="rook-assistant-fab"
        onClick={() => setIsOpen(true)}
        aria-label="Open Rook assistant"
        title="Ask Rook"
        data-testid="rook-global-open"
      >
        <span className="rook-assistant-fab__glow" aria-hidden="true" />
        <Sparkles size={22} aria-hidden="true" />
        <span className="rook-assistant-fab__label">Rook</span>
      </button>
    );
  }

  if (isMinimized) {
    return (
      <button
        type="button"
        className="rook-assistant-pill"
        onClick={() => setIsMinimized(false)}
        aria-label="Restore Rook assistant"
        data-testid="rook-global-restore"
      >
        <Sparkles size={16} aria-hidden="true" />
        <span>{assistantMode === 'create' ? 'Rook Create' : pageMeta.label}</span>
        {assistantMode === 'chat' && messages.length > 0 && <strong>{messages.length}</strong>}
      </button>
    );
  }

  return (
    <aside className="rook-assistant-panel" aria-label="Rook AI assistant" data-testid="rook-global-panel">
      <header className="rook-assistant-header">
        <div className="rook-assistant-orb" aria-hidden="true">
          <Sparkles size={18} />
        </div>
        <div className="rook-assistant-title">
          <span>ROOK</span>
          <strong>{assistantMode === 'create' ? 'Create Studio' : pageMeta.label}</strong>
          <small>{assistantMode === 'create' ? 'Generate → review → edit → save' : pageMeta.subtitle}</small>
        </div>
        <div className="rook-assistant-actions">
          <button type="button" onClick={() => setIsMinimized(true)} aria-label="Minimise Rook">
            <Minimize2 size={15} />
          </button>
          <button type="button" onClick={() => setIsOpen(false)} aria-label="Close Rook">
            <X size={16} />
          </button>
        </div>
      </header>

      {canCreate && (
        <div style={modeTabsStyle}>
          <button type="button" onClick={() => setAssistantMode('chat')} style={modeTabStyle(assistantMode === 'chat')}><MessageCircle size={13} /> Ask</button>
          <button type="button" onClick={() => setAssistantMode('create')} style={modeTabStyle(assistantMode === 'create')}><Wand2 size={13} /> Create</button>
        </div>
      )}

      {assistantMode === 'create' && canCreate ? (
        <main className="rook-assistant-messages" style={{ overflowY: 'auto' }}>
          <RookCreateStudio campaignId={campaignId} />
        </main>
      ) : (
        <>
          <div className="rook-assistant-chip-row" aria-label="Rook can help with">
            {chips.map((chip) => (
              <button key={chip} type="button" onClick={() => sendMessage(chip)} disabled={loading}>
                {chip}
              </button>
            ))}
          </div>

          <main className="rook-assistant-messages">
            {messages.length === 0 && (
              <section className="rook-assistant-empty">
                <div className="rook-assistant-empty__icon"><Wand2 size={24} /></div>
                <h3>Ask Rook anything here.</h3>
                <p>{canCreate ? 'Use Ask for ideas and advice, or switch to Create when you want a reviewable campaign draft.' : 'Rook carries page-aware player help, GM prep, homebrew checks, name banks, quest hooks, and rules guidance.'}</p>
                {contextNote && (
                  <p className="rook-assistant-context-note">{contextNote}</p>
                )}
                <div className="rook-assistant-playbook" aria-label="Best ways to use Rook here">
                  <span>Best here</span>
                  <ul>
                    {playbook.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </div>
                <div className="rook-assistant-starters">
                  {starters.map((starter) => (
                    <button key={starter} type="button" onClick={() => sendMessage(starter)} disabled={loading}>
                      <BookOpen size={13} />
                      {starter}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {messages.map((message, index) => (
              <article key={`${message.timestamp}-${index}`} className={`rook-assistant-message is-${message.role}${message.isError ? ' is-error' : ''}`}>
                <div className="rook-assistant-message__bubble">
                  {message.content}
                </div>
                {message.role === 'assistant' && !message.isError && (
                  <button type="button" className="rook-assistant-copy" onClick={() => handleCopy(message.content, index)}>
                    <Copy size={11} />
                    {copiedIndex === index ? 'Copied' : 'Copy'}
                  </button>
                )}
              </article>
            ))}

            {loading && (
              <div className="rook-assistant-thinking">
                <Loader size={15} className="animate-spin" />
                <span>Rook is thinking…</span>
              </div>
            )}
            <div ref={scrollRef} />
          </main>

          <footer className="rook-assistant-compose">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  sendMessage();
                }
              }}
              placeholder={`Ask ${pageMeta.label}…`}
              rows={2}
              data-testid="rook-global-input"
            />
            <button
              type="button"
              onClick={() => sendMessage()}
              disabled={loading || !input.trim()}
              aria-label="Send message to Rook"
              data-testid="rook-global-send"
            >
              {loading ? <Loader size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          </footer>
        </>
      )}
    </aside>
  );
}

const modeTabsStyle = {
  display: 'flex', gap: 5, padding: '8px 12px 0',
};
const modeTabStyle = (active) => ({
  border: `1px solid ${active ? 'rgba(224, 126, 46,0.7)' : 'rgba(224, 126, 46,0.18)'}`,
  background: active ? 'rgba(var(--guild-h3-rgb),0.10)' : '#102B40',
  color: '#FFFFFF',
  padding: '5px 9px', borderRadius: 5, fontWeight: 800, fontSize: 11,
  display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer',
});

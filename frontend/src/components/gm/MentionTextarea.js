import React, { useId, useMemo, useRef, useState } from 'react';
import { MENTION_KINDS, activeMentionQuery, insertMention, mentionMatches } from '@/lib/mentions';
import './MentionTextarea.css';

/**
 * A textarea that suggests NPCs, places and quests after "@". Choosing one
 * inserts "@Name" into the text; it never changes the campaign. Arrow keys
 * move through the list, Enter or Tab picks, Escape closes it.
 */
export default function MentionTextarea({ value, onChange, index = [], onKeyDown, className = '', style, ...props }) {
  const ref = useRef(null);
  const listId = useId();
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissedAt, setDismissedAt] = useState(-1);

  const mention = index.length ? activeMentionQuery(value, caret) : null;
  const query = mention ? mention.query : null;
  const matches = useMemo(() => (query === null ? [] : mentionMatches(index, query)), [index, query]);
  const open = Boolean(mention && matches.length && dismissedAt !== mention.start);
  const current = open ? Math.min(active, matches.length - 1) : 0;

  const track = (event) => setCaret(event.target.selectionStart ?? 0);

  const choose = (row) => {
    const next = insertMention(value, mention.start, caret, row.name);
    onChange(next.text);
    setCaret(next.caret);
    setActive(0);
    setDismissedAt(mention.start);
    window.requestAnimationFrame(() => {
      const field = ref.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(next.caret, next.caret);
    });
  };

  const handleKeyDown = (event) => {
    if (open) {
      if (event.key === 'ArrowDown') { event.preventDefault(); setActive((current + 1) % matches.length); return; }
      if (event.key === 'ArrowUp') { event.preventDefault(); setActive((current - 1 + matches.length) % matches.length); return; }
      if ((event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault();
        choose(matches[current]);
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); setDismissedAt(mention.start); return; }
    }
    onKeyDown?.(event);
  };

  return (
    <div className="rq-mention">
      <textarea
        {...props}
        ref={ref}
        value={value}
        className={className}
        style={style}
        onChange={(event) => { onChange(event.target.value); track(event); setActive(0); }}
        onKeyDown={handleKeyDown}
        onKeyUp={track}
        onClick={track}
        onSelect={track}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-expanded={open}
        aria-activedescendant={open ? `${listId}-${current}` : undefined}
      />
      {open && (
        <ul id={listId} role="listbox" className="rq-mention__list" aria-label="Link an NPC, place or quest" data-testid="mention-suggestions">
          {matches.map((row, position) => (
            <li
              key={`${row.kind}-${row.id || row.name}`}
              id={`${listId}-${position}`}
              role="option"
              aria-selected={position === current}
              className={`rq-mention__option${position === current ? ' is-active' : ''}`}
              onMouseDown={(event) => { event.preventDefault(); choose(row); }}
              onMouseEnter={() => setActive(position)}
            >
              <span className="rq-mention__name">{row.name}</span>
              <span className="rq-mention__kind">{MENTION_KINDS[row.kind]?.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

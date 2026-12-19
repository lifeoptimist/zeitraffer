import { useId, useMemo, useRef, useState } from 'react';
import type { LineInfo, StopInfo } from '@dl/shared';
import { normalize } from '../format';
import { EmptyState, Icon, LineBadge } from './common';

type Result = { kind: 'line'; line: LineInfo } | { kind: 'stop'; stop: StopInfo };

interface Props {
  lines: LineInfo[];
  stops: StopInfo[];
  lineMap: Map<string, LineInfo>;
  onPickLine(id: string): void;
  onPickStop(id: string): void;
  onOpenFilter(): void;
  filterActive: boolean;
  disabled: boolean;
}

export function SearchBar({
  lines,
  stops,
  lineMap,
  onPickLine,
  onPickStop,
  onOpenFilter,
  filterActive,
  disabled,
}: Props) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const index = useMemo(() => stops.map((s) => ({ s, n: normalize(s.name) })), [stops]);

  const results: Result[] = useMemo(() => {
    const nq = normalize(q);
    if (!nq) return [];
    const ls: Result[] = lines
      .filter(
        (l) => l.name.toLowerCase() === q.trim().toLowerCase() || normalize(l.name).startsWith(nq),
      )
      .slice(0, 4)
      .map((line) => ({ kind: 'line', line }));
    const words = nq.split(' ');
    const ss = index
      .filter(({ n }) => words.every((w) => n.includes(w)))
      .map(({ s, n }) => ({ s, score: (n.startsWith(nq) ? 0 : 1) + n.length / 100 }))
      .sort((a, b) => a.score - b.score)
      .slice(0, 8)
      .map(({ s }) => ({ kind: 'stop', stop: s }) as Result);
    return [...ls, ...ss];
  }, [q, lines, index]);

  const pick = (r: Result) => {
    if (r.kind === 'line') onPickLine(r.line.id);
    else onPickStop(r.stop.id);
    setQ('');
    setOpen(false);
    input.current?.blur();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter' && results[active]) {
      e.preventDefault();
      pick(results[active]);
    } else if (e.key === 'Escape') {
      setQ('');
      setOpen(false);
    }
  };

  const showList = open && q.trim().length > 0;

  return (
    <div className="topbar">
      <div className={`search ${showList ? 'has-results' : ''}`}>
        <span className="search-icon" aria-hidden="true">
          <Icon name="search" size={20} />
        </span>
        <label className="visually-hidden" htmlFor={`${listId}-input`}>
          Haltestelle oder Linie suchen
        </label>
        <input
          ref={input}
          id={`${listId}-input`}
          type="search"
          inputMode="search"
          autoComplete="off"
          enterKeyHint="search"
          placeholder="Haltestelle oder Linie suchen"
          value={q}
          disabled={disabled}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKey}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        />
        {q ? (
          <button
            type="button"
            className="icon-btn"
            aria-label="Suche leeren"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQ('');
              input.current?.focus();
            }}
          >
            <Icon name="close" size={18} />
          </button>
        ) : null}
        <span className="search-divider" aria-hidden="true" />
        <button
          type="button"
          className={`icon-btn filter-btn ${filterActive ? 'active' : ''}`}
          onClick={onOpenFilter}
          aria-label={filterActive ? 'Filter (aktiv)' : 'Filter'}
        >
          <Icon name="filter" />
          {filterActive ? <span className="dot" aria-hidden="true" /> : null}
        </button>
      </div>
      {showList ? (
        <ul id={listId} className="search-results" role="listbox" aria-label="Suchergebnisse">
          {results.length === 0 ? (
            <li className="no-results" role="presentation">
              <EmptyState
                icon="search"
                title="Nichts gefunden"
                text={`Keine Haltestelle oder Linie zu „${q}“.`}
              />
            </li>
          ) : (
            results.map((r, i) => (
              <li
                key={r.kind === 'line' ? `l-${r.line.id}` : `s-${r.stop.id}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'active' : ''}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
                onMouseEnter={() => setActive(i)}
              >
                {r.kind === 'line' ? (
                  <>
                    <LineBadge line={r.line} />
                    <span className="res-main">
                      <span className="res-title">
                        {r.line.mode === 'tram' ? 'Straßenbahn' : 'Bus'} {r.line.name}
                      </span>
                      <span className="res-sub">Linienverlauf auf der Karte zeigen</span>
                    </span>
                  </>
                ) : (
                  <>
                    <span className="stop-icon sm" aria-hidden="true">
                      H
                    </span>
                    <span className="res-main">
                      <span className="res-title">{r.stop.name}</span>
                      <span className="res-lines">
                        {r.stop.lines.slice(0, 8).map((l) => (
                          <LineBadge key={l} line={lineMap.get(l)} size="sm" />
                        ))}
                      </span>
                    </span>
                  </>
                )}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

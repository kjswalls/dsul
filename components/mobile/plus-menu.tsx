'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Clock, Folder, ImagePlus, Plus, Repeat, X } from 'lucide-react';
import { ADD_REPEATS, detailsFor, type AddDetails } from '@/lib/add-details';
import { ITEM_FILE_LIMITS, fileBadge, isThumbable } from '@/lib/item-files';
import { useItemFilesStore } from '@/lib/item-files-store';
import { usePlannerStore } from '@/lib/planner-store';
import { selectPlannerSettled } from '@/lib/planner-ready';
import { REPEAT_FREQUENCY_LABELS, type Item, type Project } from '@/lib/planner-types';
import { MAX_MENTION_CHOICES, mentionChoices } from '@/lib/chat-mentions';
import { formatCueTime } from '@/lib/reminders/copy';
import { cn } from '@/lib/utils';

/**
 * The phone field's + key and its menu (P2, Kirby 2026-12-26): a photo or a
 * file for the new item, and the details that would otherwise be set after
 * adding it (a time, a project, a repeat). What is picked stands in a strip
 * just above the field (`AddDetailsStrip`) until ↵ files the item with it
 * (lib/held-captures.ts captureWithDetails). A time and a repeat need a day,
 * so they are offered only while the field adds to Today.
 *
 * The key waits for the planner to settle: details are never held through a
 * cold load the way the words are.
 */

/** A press on a key or a row keeps the caret, so the keyboard stays up. */
export const keep = {
  onPointerDown: (e: React.PointerEvent) => e.preventDefault(),
  onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
};

export function PlusKey({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const ready = usePlannerStore(selectPlannerSettled);
  return (
    <button
      type="button"
      data-testid="mobile-plus-key"
      data-m-key=""
      data-plus-key=""
      aria-label="Add a photo, file or details"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-pressed={open}
      disabled={!ready}
      {...keep}
      onClick={onToggle}
      className="flex size-[var(--m-field-key,36px)] flex-none items-center justify-center rounded-[var(--m-field-key-radius,9px)] bg-surface-3 text-foreground disabled:opacity-100"
    >
      <Plus className="size-[18px]" strokeWidth={2} aria-hidden />
    </button>
  );
}

const row =
  'relative flex h-11 w-full items-center gap-3 px-3 text-left text-[15px] text-foreground [&+&]:border-t-[0.5px] [&+&]:border-[var(--m-frost-rim)]';
const value = 'ml-auto truncate pl-2 text-[13px] text-muted-foreground';

/**
 * A phone field's menu (the + key's, on every tab): frosted glass over the
 * planner, growing out of the key's corner (.plus-menu in globals.css). A
 * press anywhere else closes it, as does Escape; the key (marked
 * data-plus-key) toggles it itself.
 */
export function FieldMenu({
  label,
  testId,
  onClose,
  children,
}: {
  label: string;
  testId: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (ref.current?.contains(t) || t.closest('[data-plus-key]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      data-testid={testId}
      className="plus-menu absolute bottom-full left-0 z-20 mb-2 w-[240px] overflow-hidden rounded-2xl p-1"
    >
      {children}
    </div>
  );
}

type View = 'root' | 'project' | 'repeat';

export function PlusMenu({
  dated,
  details,
  onChange,
  onClose,
}: {
  /** The field adds to Today (a day), so a time and a repeat can be set. */
  dated: boolean;
  details: AddDetails;
  onChange: (next: AddDetails) => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<View>('root');
  const projects = usePlannerStore((s) => s.projects);
  const timeFormat = usePlannerStore((s) => s.timeFormat);
  const filesOn = useItemFilesStore((s) => s.available) !== false;
  const sorted = useMemo(
    () => [...projects].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    [projects]
  );
  const room = ITEM_FILE_LIMITS.perItem - details.files.length;

  return (
    <FieldMenu label="Add to this item" testId="plus-menu" onClose={onClose}>
      {view === 'root' && (
        <>
          {filesOn && room > 0 && (
            // A label, so the tap itself opens the picker (iOS opens it only
            // from the person's own tap).
            <label role="menuitem" className={row} data-testid="plus-menu-files">
              <ImagePlus className="size-[18px] text-muted-foreground" aria-hidden />
              Photo or file
              <input
                type="file"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []).slice(0, room);
                  e.target.value = '';
                  if (picked.length) onChange({ ...details, files: [...details.files, ...picked] });
                  onClose();
                }}
              />
            </label>
          )}
          {dated && (
            // The system's own time wheel: the input covers the row, so the
            // tap lands on it.
            <label role="menuitem" className={row} data-testid="plus-menu-time">
              <Clock className="size-[18px] text-muted-foreground" aria-hidden />
              Time
              {details.startTime && <span className={value}>{formatCueTime(details.startTime, timeFormat)}</span>}
              <input
                type="time"
                aria-label="Time"
                value={details.startTime ?? ''}
                className="absolute inset-0 cursor-pointer px-1 opacity-0"
                onChange={(e) => {
                  const v = e.target.value;
                  onChange({ ...details, startTime: v || undefined });
                }}
                onBlur={onClose}
              />
            </label>
          )}
          <button type="button" role="menuitem" className={row} {...keep} onClick={() => setView('project')} data-testid="plus-menu-project">
            <Folder className="size-[18px] text-muted-foreground" aria-hidden />
            Project
            {details.project ? <span className={value}>{details.project}</span> : <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden />}
          </button>
          {dated && (
            <button type="button" role="menuitem" className={row} {...keep} onClick={() => setView('repeat')} data-testid="plus-menu-repeat">
              <Repeat className="size-[18px] text-muted-foreground" aria-hidden />
              Repeat
              {details.repeat ? (
                <span className={value}>{REPEAT_FREQUENCY_LABELS[details.repeat]}</span>
              ) : (
                <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden />
              )}
            </button>
          )}
        </>
      )}
      {view !== 'root' && (
        <button type="button" className={cn(row, 'text-muted-foreground')} {...keep} onClick={() => setView('root')}>
          <ChevronLeft className="size-[18px]" aria-hidden />
          {view === 'project' ? 'Project' : 'Repeat'}
        </button>
      )}
      {view === 'project' && (
        <div className="max-h-[40vh] overflow-y-auto overscroll-contain">
          {details.project && (
            <button type="button" role="menuitem" className={row} {...keep} onClick={() => (onChange({ ...details, project: undefined }), onClose())}>
              No project
            </button>
          )}
          {sorted.length === 0 && <p className="px-3 py-3 text-[13px] text-muted-foreground">No projects yet.</p>}
          {sorted.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitemradio"
              aria-checked={details.project === p.name}
              className={row}
              {...keep}
              onClick={() => (onChange({ ...details, project: p.name }), onClose())}
            >
              <span aria-hidden className="w-[18px] text-center">{p.emoji || '·'}</span>
              <span className="truncate">{p.name}</span>
            </button>
          ))}
        </div>
      )}
      {view === 'repeat' && (
        <>
          {details.repeat && (
            <button type="button" role="menuitem" className={row} {...keep} onClick={() => (onChange({ ...details, repeat: undefined }), onClose())}>
              No repeat
            </button>
          )}
          {ADD_REPEATS.map((r) => (
            <button
              key={r}
              type="button"
              role="menuitemradio"
              aria-checked={details.repeat === r}
              className={row}
              {...keep}
              onClick={() => (onChange({ ...details, repeat: r }), onClose())}
            >
              {REPEAT_FREQUENCY_LABELS[r]}
            </button>
          ))}
        </>
      )}
    </FieldMenu>
  );
}

/**
 * What the + menu has set, above the field: the files as thumbnails (or a
 * badge for a file that has none) and the details as small chips, each with
 * its own ×. Only what this add keeps shows (a time and a repeat need Today).
 */
export function AddDetailsStrip({
  details,
  dated,
  onChange,
}: {
  details: AddDetails;
  dated: boolean;
  onChange: (next: AddDetails) => void;
}) {
  const shown = detailsFor(details, dated);
  const timeFormat = usePlannerStore((s) => s.timeFormat);
  const previews = useObjectUrls(details.files);
  if (!shown.files.length && !shown.startTime && !shown.project && !shown.repeat) return null;
  const chip =
    'inline-flex h-7 max-w-[11rem] items-center gap-1.5 rounded-[9px] bg-[var(--m-frost-key)] pl-2 pr-1 text-[13px] text-foreground shadow-[inset_0_1px_0_var(--m-frost-hi),inset_0_0_0_0.5px_var(--m-frost-rim)]';
  const clear = (label: string, next: AddDetails) => (
    <button
      type="button"
      aria-label={`Remove ${label}`}
      {...keep}
      onClick={() => onChange(next)}
      className="grid size-5 flex-none place-items-center rounded-md text-muted-foreground"
    >
      <X className="size-3" aria-hidden />
    </button>
  );
  return (
    <ul className="mb-1.5 flex flex-wrap items-center gap-2 px-1" aria-label="Goes with the next add" data-testid="add-details-strip">
      {shown.files.map((f, i) => {
        const src = previews[i];
        return (
          <li key={i} className="relative" data-testid="add-details-file">
            {src ? (
              /* eslint-disable-next-line @next/next/no-img-element -- a blob: URL in memory, nothing to optimise */
              <img src={src} alt={f.name} className="size-11 rounded-[9px] border border-border object-cover" />
            ) : (
              <span className="grid size-11 place-items-center rounded-[9px] bg-[var(--m-frost-key)] font-mono text-[9px] uppercase text-muted-foreground shadow-[inset_0_0_0_0.5px_var(--m-frost-rim)]">
                {fileBadge(f.name, f.type)}
              </span>
            )}
            <button
              type="button"
              aria-label={`Remove ${f.name}`}
              {...keep}
              onClick={() => onChange({ ...details, files: details.files.filter((_, j) => j !== i) })}
              className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm"
            >
              <X className="size-3" aria-hidden />
            </button>
          </li>
        );
      })}
      {shown.startTime && (
        <li className={chip} data-testid="add-details-time">
          <Clock className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="truncate">{formatCueTime(shown.startTime, timeFormat)}</span>
          {clear('the time', { ...details, startTime: undefined })}
        </li>
      )}
      {shown.project && (
        <li className={chip} data-testid="add-details-project">
          <Folder className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="truncate">{shown.project}</span>
          {clear('the project', { ...details, project: undefined })}
        </li>
      )}
      {shown.repeat && (
        <li className={chip} data-testid="add-details-repeat">
          <Repeat className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="truncate">{REPEAT_FREQUENCY_LABELS[shown.repeat]}</span>
          {clear('the repeat', { ...details, repeat: undefined })}
        </li>
      )}
    </ul>
  );
}

/** A preview link per picture, made once per file and let go when it goes. */
function useObjectUrls(files: readonly File[]): (string | undefined)[] {
  const cache = useRef(new Map<File, string>());
  const [urls, setUrls] = useState<(string | undefined)[]>([]);
  useEffect(() => {
    const map = cache.current;
    const make = typeof URL.createObjectURL === 'function';
    for (const f of files) {
      if (make && isThumbable(f.type) && !map.has(f)) map.set(f, URL.createObjectURL(f));
    }
    for (const [f, url] of map) {
      if (!files.includes(f)) {
        URL.revokeObjectURL(url);
        map.delete(f);
      }
    }
    setUrls(files.map((f) => map.get(f)));
  }, [files]);
  useEffect(() => {
    const map = cache.current;
    return () => {
      for (const url of map.values()) URL.revokeObjectURL(url);
      map.clear();
    };
  }, []);
  return urls;
}

/**
 * Ask's + menu on the phone (A2, Kirby 2026-12-26): a picture from the
 * library or the camera for the connected model, and "An item or project…",
 * which points the question at one. What a pick does stays inside the rules
 * every Ask box already keeps (memory/plans/ai-vision.md): an item is written
 * in as an @ mention, which the send finds again and gives the model that
 * item's detail for; a project is written in as the words "Ask about this…"
 * writes (lib/container-asks.ts), its open members named, so what the model
 * is told about it is what the box shows.
 */
export function AskPlusMenu({
  pictures,
  onLibrary,
  onCamera,
  onItem,
  onProject,
  onClose,
}: {
  /** Pictures can go with this message (the connected model answers, and there is room). */
  pictures: boolean;
  onLibrary: () => void;
  onCamera: () => void;
  onItem: (item: Item) => void;
  onProject: (project: Project) => void;
  onClose: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const items = usePlannerStore((s) => s.items);
  const projects = usePlannerStore((s) => s.projects);
  const q = query.trim().toLowerCase();
  const projectHits = useMemo(
    () =>
      projects
        .filter((p) => p.name.trim() && (!q || p.name.toLowerCase().includes(q)))
        .sort((a, b) => {
          const ra = q && a.name.toLowerCase().startsWith(q) ? 0 : 1;
          const rb = q && b.name.toLowerCase().startsWith(q) ? 0 : 1;
          return ra - rb || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        })
        .slice(0, MAX_MENTION_CHOICES),
    [projects, q]
  );
  const itemHits = useMemo(() => mentionChoices(items, query), [items, query]);

  return (
    <FieldMenu label="Add to your question" testId="ask-plus-menu" onClose={onClose}>
      {!picking ? (
        <>
          {pictures && (
            <>
              <button type="button" role="menuitem" className={row} {...keep} onClick={onLibrary} data-testid="ask-plus-library">
                <ImagePlus className="size-[18px] text-muted-foreground" aria-hidden />
                Photo library
              </button>
              <button type="button" role="menuitem" className={row} {...keep} onClick={onCamera} data-testid="ask-plus-camera">
                <Camera className="size-[18px] text-muted-foreground" aria-hidden />
                Take photo
              </button>
            </>
          )}
          <button type="button" role="menuitem" className={row} {...keep} onClick={() => setPicking(true)} data-testid="ask-plus-about">
            <Folder className="size-[18px] text-muted-foreground" aria-hidden />
            An item or project…
          </button>
        </>
      ) : (
        <>
          <div className="flex items-center gap-1 px-1 pb-1">
            <button
              type="button"
              aria-label="Back"
              {...keep}
              onClick={() => (setPicking(false), setQuery(''))}
              className="grid size-9 flex-none place-items-center text-muted-foreground"
            >
              <ChevronLeft className="size-[18px]" aria-hidden />
            </button>
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find an item or project"
              aria-label="Find an item or project"
              data-testid="ask-plus-find"
              className="h-9 min-w-0 flex-1 rounded-[9px] bg-[var(--m-frost-key)] px-2.5 text-[16px] text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="max-h-[40vh] overflow-y-auto overscroll-contain">
            {projectHits.map((p) => (
              <button key={p.id} type="button" role="menuitem" className={row} {...keep} onClick={() => onProject(p)} data-testid="ask-plus-project">
                <Folder className="size-[18px] flex-none text-muted-foreground" aria-hidden />
                <span className="truncate">{p.name}</span>
                <span className={value}>Project</span>
              </button>
            ))}
            {itemHits.map((item) => (
              <button key={item.id} type="button" role="menuitem" className={row} {...keep} onClick={() => onItem(item)} data-testid="ask-plus-item">
                <span aria-hidden className="size-[18px] flex-none" />
                <span className="truncate">{item.title}</span>
              </button>
            ))}
            {projectHits.length === 0 && itemHits.length === 0 && (
              <p className="px-3 py-3 text-[13px] text-muted-foreground">Nothing matches.</p>
            )}
          </div>
        </>
      )}
    </FieldMenu>
  );
}

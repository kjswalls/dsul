'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { ContainerContextMenu } from '@/components/planner/container-context-menu';
import { ChoiceChip, ColorChip } from '@/components/primitives/organizer-chips';
import { usePlannerStore } from '@/lib/planner-store';
import { useUIStore } from '@/lib/ui-store';
import { isSeasonActiveOn } from '@/lib/active';
import {
  byName,
  countLive,
  matching,
  seasonPillLabel,
  useLiveItemIds,
  useLiveRoutineIds,
  useToday,
} from '@/lib/collections';
import { ObjectRow } from '../primitives';
import { DetailColumn, OpenAsPageLink, DetailHead, ListColumn, SectionWelcome } from '../detail-parts';
import { ContainerActivity } from '../container-activity';
import { ContainerCreateForm } from '../container-create-form';
import { seasonStates } from '../container-fields';
import { DELETE_CONFIRM_LABELS, deleteConsequence, deleteTitle } from '@/lib/organize-copy';
import { SeasonPath } from '@/components/planner/season-path';
import {
  SeasonDatesChip,
  SeasonIconChip,
  SeasonNotes,
  SeasonSwitch,
  SeasonTitle,
} from '@/components/ai/rail/season-head';
import type { Item, Season } from '@/lib/planner-types';

/**
 * SEASONS — a stretch of life that switches whole routines on and off.
 *
 * Moved from ManageCollectionsDialog with every data-testid intact
 * (memory/plans/organize-console.md, Phase 2). The three things worth knowing
 * before changing anything here are all about the tri-state:
 *
 *   On / Off are MANUAL OVERRIDES and always win — a person who flips a season
 *   by hand ("we came back early") must never be second-guessed by a date they
 *   set weeks ago. Only Dates is date-resolved, which is why the range renders
 *   under Dates alone: pickers beside On or Off would be controls with no
 *   effect. The dates stay on the row meanwhile, waiting.
 */
export function SeasonsSection({
  selectedId,
  onSelect,
  creating,
  onNew,
  onCreated,
}: {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  creating: boolean;
  onNew: () => void;
  onCreated: (id: string | null) => void;
}) {
  const seasons = usePlannerStore((s) => s.seasons);
  const collectionsAvailable = usePlannerStore((s) => s.collectionsAvailable);
  const userId = usePlannerStore((s) => s.userId);
  const isLoading = usePlannerStore((s) => s.isLoading);
  const liveIds = useLiveItemIds();
  const liveRoutineIds = useLiveRoutineIds();
  const { todayStr } = useToday();

  const [query, setQuery] = useState('');

  const selected = seasons.find((p) => p.id === selectedId) ?? null;
  const visible = matching(seasons, query, byName);
  const canCreate = collectionsAvailable && !!userId && !isLoading;
  const showCreate = canCreate && (creating || seasons.length === 0);

  return (
    <>
      <ListColumn
        eyebrow="SEASONS"
        count={visible.length}
        hasSelection={!!selected || showCreate}
        filter={{
          value: query,
          onChange: setQuery,
          placeholder: 'Filter seasons…',
          testId: 'season-filter',
        }}
        onNew={{
          onClick: onNew,
          label: 'New season',
          testId: 'season-new',
          disabled: !canCreate,
        }}
      >
        {!collectionsAvailable ? (
          <p
            className="text-muted-foreground px-[7px] pt-2 text-xs"
            data-testid="collections-unavailable"
          >
            Routines and seasons aren&apos;t available on this account yet.
          </p>
        ) : seasons.length === 0 ? (
          <p className="text-muted-foreground px-[7px] pt-2 text-xs">No seasons yet.</p>
        ) : (
          visible.map((season) => (
            <ObjectRow
              key={season.id}
              testId="season-row"
              idAttr={{ 'data-season-id': season.id }}
              wrap={(row) => (
                <ContainerContextMenu kind="season" id={season.id} inConsole>
                  {row}
                </ContainerContextMenu>
              )}
              icon={season.icon}
              color={season.color}
              name={season.name}
              selected={selectedId === season.id}
              pill={seasonPillLabel(season, todayStr)}
              pillTestId="season-state-pill"
              // Both member arrays. Routines are the members a season is
              // usually built out of, and one holding only routines would
              // otherwise read as empty.
              count={
                countLive(season.itemIds, liveIds) +
                countLive(season.routineIds, liveRoutineIds)
              }
              onSelect={() => onSelect(season.id)}
            />
          ))
        )}
      </ListColumn>

      <DetailColumn hasSelection={!!selected || showCreate}>
        {showCreate ? (
          <ContainerCreateForm
            kind="season"
            autoFocus={creating}
            onCreated={onCreated}
            onCancel={seasons.length > 0 ? () => onCreated(null) : undefined}
          />
        ) : selected ? (
          <SeasonDetail season={selected} onBack={() => onSelect(null)} />
        ) : (
          <SectionWelcome section="seasons">
            A season is a stretch of life, like a summer or a term, that switches whole routines on
            and off.
          </SectionWelcome>
        )}
      </DetailColumn>
    </>
  );
}

function SeasonDetail({ season, onBack }: { season: Season; onBack: () => void }) {
  const items = usePlannerStore((s) => s.items);
  const updateSeason = usePlannerStore((s) => s.updateSeason);
  const setSeasonState = usePlannerStore((s) => s.setSeasonState);
  const removeSeason = usePlannerStore((s) => s.removeSeason);
  const confirm = useUIStore((s) => s.confirm);
  const liveIds = useLiveItemIds();
  const liveRoutineIds = useLiveRoutineIds();
  const { todayStr } = useToday();

  const live = isSeasonActiveOn(season, todayStr);
  const members = season.itemIds
    .map((id) => items.find((i) => i.id === id))
    .filter((i): i is Item => !!i);
  const itemCount = countLive(season.itemIds, liveIds);
  const routineCount = countLive(season.routineIds, liveRoutineIds);

  /**
   * What deleting actually does, and the half of it a user would never guess.
   * Trashing a season REMOVES ITS PATHS, so a routine it was the only holder
   * of falls back to standalone and its members reappear. "Delete" reads as
   * subtraction; here it can add rows back to today's grid, and that has to be
   * on the button rather than discovered afterwards. The words are
   * lib/organize-copy.ts deleteConsequence, shared with the iPhone's confirm.
   */
  const requestDelete = () =>
    confirm({
      title: deleteTitle('season', season.name),
      description: deleteConsequence({ kind: 'season', name: season.name, itemCount, routineCount, live }, 'web'),
      confirmLabel: DELETE_CONFIRM_LABELS.season,
      destructive: true,
      onConfirm: () => {
        removeSeason(season.id);
        onBack();
      },
    });

  // The rail's panel in the console's frame (Kirby's pick A with C's switch
  // card, 2026-12-12): the same title, note, chips, switch card and body.
  return (
    <div
      className="flex flex-col gap-4"
      data-testid="season-detail"
      data-season-id={season.id}
    >
      <DetailHead
        kind="Season"
        color={season.color}
        name={season.name}
        testPrefix="season"
        back={{ label: 'Seasons', testId: 'season-detail-back', onBack }}
        actions={<OpenAsPageLink href={`/season/${season.id}`} testId="season-open-page" />}
        menu={[
          {
            label: 'Delete season',
            icon: <Trash2 className="size-3.5" />,
            testId: 'season-delete',
            destructive: true,
            onSelect: requestDelete,
          },
        ]}
      />

      <SeasonTitle season={season} testId="season-name-input" />
      <SeasonNotes season={season} testId="season-notes" />

      <div className="flex flex-wrap items-center gap-1.5">
        {/* setSeasonState DIRECTLY, never through updateSeason: it stamps its
            own history label and its own optimistic `updatedAt`. */}
        <ChoiceChip
          label="Status"
          value={season.state}
          options={seasonStates(live)}
          testIdPrefix="season-state"
          onChange={(state) => setSeasonState(season.id, state)}
        />
        <SeasonDatesChip season={season} testIdPrefix="season-runs" />
        <ColorChip
          value={season.color}
          testId="season-color"
          onChange={(color) => updateSeason(season.id, { color })}
        />
        <SeasonIconChip season={season} testId="season-icon" />
      </div>

      <SeasonSwitch season={season} testPrefix="season" />

      <SeasonPath season={season} testPrefix="season" />

      <ContainerActivity members={members} testId="season-activity" />
    </div>
  );
}

import { NextResponse } from 'next/server';
import { z } from 'zod';

import { authenticateAppRequest, dbErrorResponse } from './app-auth';
import { DateStrSchema, invalid, parseBody, pauseZone, refused } from './app-http';
import { currentAway, planReturns, upcomingAway, type AwayPeriod } from './away';
import { createAwayPeriod, deleteAwayPeriod, fetchAwayPeriods, fetchItems, fetchRoutines, updateAwayPeriod } from './db';
import { toDateStr } from './recurrence';

/**
 * The iPhone's vacation mode: POST /api/app/vacation, what lib/away-store.ts
 * `start` and `end` do for the web's card. The phone sends the trip as it
 * stands on the pass; which row that changes, and the easing waves
 * (planReturns), are decided here, from the stored items, as the web decides
 * them from its own.
 *
 * Every statement runs on the caller's own client, so RLS is the tenant guard.
 */
const Ids = z.array(z.string().min(1).max(64)).max(1000);

export const VacationWriteSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('start'),
      startsOn: DateStrSchema,
      /** The day you're back, exclusive. Left out = until "I'm back". */
      endsOn: DateStrSchema.optional(),
      keep: z.object({ itemIds: Ids, routineIds: Ids }).strict(),
      timeZone: z.string().max(64).optional(),
    })
    .strict(),
  z.object({ action: z.literal('end'), timeZone: z.string().max(64).optional() }).strict(),
]);

/**
 * Start, schedule or change the one trip (`start`), or end it (`end`).
 * Answers `{ awayPeriods }`, every trip as the planner read sends them. 400
 * `invalid` for a day that can't be (a first day in the past that isn't the
 * running trip's own, a day back that isn't after it and today), 409
 * `no_trip` for an end with nothing to end, 503 `unavailable` without
 * migration 071.
 */
export async function postVacation(req: Request): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  const { userId, client } = auth;
  const body = await parseBody(req, VacationWriteSchema);
  if (body instanceof Response) return body;

  try {
    const [zone, periods] = await Promise.all([
      pauseZone(client, userId, body.timeZone),
      fetchAwayPeriods(userId, client),
    ]);
    if (!periods) return NextResponse.json({ error: 'unavailable' }, { status: 503 });
    const todayStr = toDateStr(new Date(), zone);
    const trip = currentAway(periods, todayStr) ?? upcomingAway(periods, todayStr);
    /** The waves, planned from what the server holds. */
    const returnsFor = async (startsOn: string, keep: AwayPeriod['keep'], endsOn: string) => {
      const [items, routines] = await Promise.all([fetchItems(userId, undefined, client), fetchRoutines(userId, client)]);
      return planReturns(items, { startsOn, keep }, endsOn, routines ?? undefined);
    };

    if (body.action === 'end') {
      if (!trip) return refused('no_trip', 409);
      if (trip.startsOn >= todayStr) {
        // Not begun, or begun today: nothing to come back from.
        await deleteAwayPeriod(userId, trip.id, client);
      } else {
        const returns = await returnsFor(trip.startsOn, trip.keep, todayStr);
        await updateAwayPeriod(userId, trip.id, { endsOn: todayStr, returns }, client);
      }
    } else {
      const { startsOn, endsOn } = body;
      if (startsOn < todayStr && startsOn !== trip?.startsOn) return invalid();
      if (endsOn && (endsOn <= startsOn || endsOn <= todayStr)) return invalid();
      // The phone's list has no projects, so the ones a trip already keeps stay.
      const keep = { ...body.keep, projectIds: trip?.keep.projectIds ?? [] };
      const returns = endsOn ? await returnsFor(startsOn, keep, endsOn) : {};
      if (trip) await updateAwayPeriod(userId, trip.id, { startsOn, endsOn, keep, returns }, client);
      else await createAwayPeriod(userId, { id: crypto.randomUUID(), startsOn, endsOn, keep, returns, fromTrip: {} }, client);
    }
    return NextResponse.json({ awayPeriods: (await fetchAwayPeriods(userId, client)) ?? [] });
  } catch (err) {
    return dbErrorResponse(err, 'app/vacation');
  }
}

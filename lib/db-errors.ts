/**
 * Whether a failed database call says anything about the write it carried.
 *
 * `transient`: the database or the way to it was busy, slow or gone. The same
 * call may well succeed later, so whoever sent it keeps it and tries again.
 * Everything else is an answer, or an error this file does not know.
 *
 * The codes, all as postgrest-js hands them back (it gives the body's `code`,
 * never the HTTP status):
 *  - Postgres SQLSTATEs: 57014 (statement timeout), 57P01 to 57P03 (shutting
 *    down or starting up), 53xxx (out of connections, memory or disk),
 *    08xxx (connection lost), 40001 and 40P01 (serialization, deadlock),
 *    55P03 (lock not available);
 *  - PostgREST: PGRST000 to PGRST003 (no connection, or none free in the pool
 *    in time);
 *  - no code at all, with a message that is a failed fetch or a gateway's page
 *    (a 502 to 504 or Cloudflare's 52x arrives as HTML, never as JSON).
 */
export function isTransientDbError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { code, message, name } = err as { code?: unknown; message?: unknown; name?: unknown };
  if (typeof code === 'string' && code !== '') {
    return /^(57014|57P0[1-3]|53\w{3}|08\w{3}|40001|40P01|55P03|PGRST00[0-3])$/.test(code);
  }
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  return (
    typeof message === 'string' &&
    (/fetch failed|failed to fetch|load failed|networkerror|network request failed|aborted|timed? ?out/i.test(message) ||
      /^\s*<(!doctype|html)/i.test(message))
  );
}

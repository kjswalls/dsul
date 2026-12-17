import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Bug reports and ideas, from the web dialog (/api/bug-report) and the iPhone
 * (/api/app/feedback): one core for both doors.
 *
 * SAVE FIRST, THEN FILE. The report is written to `bug_reports` (service role,
 * no policies; migration 094) before GitHub is asked for an issue. If GitHub
 * refuses (an expired token, an outage), the row keeps
 * `github_issue_number` null and the person still hears "sent": the reminders
 * cron files it later (`retryUnfiled`). The old route wrote its row only after
 * GitHub said yes, so a dead token lost every report without a trace.
 *
 * THE REPO IS PUBLIC. What goes into the issue is the person's own words and
 * the device line, never their email or user id, which stay in the row.
 * `FEEDBACK_GITHUB_REPO` (owner/name) sends issues elsewhere, such as a private
 * repo; it defaults to kjswalls/dsul.
 *
 * CLAIM, THEN FILE. A public issue filed twice can't be taken back, so each
 * row is filed at most once: it is claimed (`filing_at`) before GitHub is
 * asked, by its own request at insert and by the cron with a conditional
 * update. Only a refusal GitHub actually answered releases the claim. A row
 * left claimed (the function died, or the issue was filed but the row update
 * failed) is never retried: it stays in the table, unfiled, for Kirby to read,
 * rather than risk a duplicate.
 *
 * AHEAD OF 094. If the new columns are missing, the old order runs (file, then
 * write the legacy row), so a deploy that lands before the migration behaves
 * exactly as before.
 */

export type FeedbackKind = 'bug' | 'feature';
export type FeedbackSource = 'web' | 'ios';

/** The phone's own description of itself, every value a short string. */
export const DEVICE_KEYS = ['app', 'build', 'os', 'model', 'look', 'mode'] as const;
export type DeviceInfo = Partial<Record<(typeof DEVICE_KEYS)[number], string>>;

export const TITLE_MAX = 200;
export const TEXT_MAX = 8_000;
const DEVICE_VALUE_MAX = 60;

/** Reports one account may send in an hour; past it the route answers 429. */
export const HOURLY_LIMIT = 10;
/** Tries before a row stops being retried (it stays in the table either way). */
export const MAX_ATTEMPTS = 6;
/** Rows one cron tick tries to file. */
export const RETRY_BATCH = 5;

export interface FeedbackReport {
  kind: FeedbackKind;
  title: string;
  description?: string;
  steps?: string;
  source: FeedbackSource;
  device?: DeviceInfo;
}

export interface Reporter {
  userId: string | null;
  email: string | null;
}

export type SubmitResult =
  | { ok: true; filed: true; issueNumber: number }
  | { ok: true; filed: false }
  | { ok: false; error: 'failed' | 'rate_limited' };

/** A row as the store reads it back for a retry. */
export interface StoredReport extends FeedbackReport {
  id: string;
  userId: string | null;
  attempts: number;
}

type Insert = { id: string } | { missing: true } | { error: string };

/** Where reports are kept; the Supabase one is `supabaseStore`, tests pass a fake. */
export interface FeedbackStore {
  insert(report: FeedbackReport, reporter: Reporter): Promise<Insert>;
  insertLegacy(issueNumber: number, kind: FeedbackKind, reporter: Reporter): Promise<void>;
  markFiled(id: string, issueNumber: number): Promise<void>;
  /** Records the refusal and releases the claim, so the cron may try again. */
  markFailed(id: string, attempts: number, error: string): Promise<void>;
  /** Takes an unclaimed, unfiled row; true only if this call changed it. */
  claim(id: string): Promise<boolean>;
  recentCount(userId: string, since: Date): Promise<number>;
  /** Unclaimed rows still waiting to be filed, oldest first. */
  listUnfiled(limit: number): Promise<StoredReport[]>;
}

export interface FileEnv {
  token: string | undefined;
  repo: string;
  internalUserId: string | undefined;
  fetch: typeof fetch;
}

export function fileEnvFromProcess(): FileEnv {
  return {
    token: process.env.GITHUB_TOKEN,
    repo: /^[\w.-]+\/[\w.-]+$/.test(process.env.FEEDBACK_GITHUB_REPO ?? '')
      ? process.env.FEEDBACK_GITHUB_REPO!
      : 'kjswalls/dsul',
    internalUserId: process.env.KIRBY_USER_ID,
    fetch: globalThis.fetch.bind(globalThis),
  };
}

const clip = (value: string | undefined, max: number): string | undefined => {
  const t = value?.trim();
  return t ? t.slice(0, max) : undefined;
};

/** Trim and cap everything a caller sent; a report with no title is null. */
export function normalizeReport(input: {
  kind?: unknown;
  title?: unknown;
  description?: unknown;
  steps?: unknown;
  device?: unknown;
  source: FeedbackSource;
}): FeedbackReport | null {
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const kind: FeedbackKind = input.kind === 'feature' ? 'feature' : 'bug';
  let title = clip(str(input.title), TEXT_MAX);
  let description = clip(str(input.description), TEXT_MAX);
  if (!title && description) {
    // One box (the iPhone): the first line is the title, the rest the description.
    const [first, ...rest] = description.split('\n');
    title = first.trim();
    description = clip(rest.join('\n'), TEXT_MAX);
  }
  if (!title) return null;
  if (title.length > TITLE_MAX) {
    // A long first line keeps all its words in the description.
    description = clip([title, description].filter(Boolean).join('\n\n'), TEXT_MAX);
    title = `${title.slice(0, TITLE_MAX - 1).trimEnd()}…`;
  }
  const steps = kind === 'bug' ? clip(str(input.steps), TEXT_MAX) : undefined;
  let device: DeviceInfo | undefined;
  if (input.device && typeof input.device === 'object') {
    const raw = input.device as Record<string, unknown>;
    for (const key of DEVICE_KEYS) {
      const value = clip(str(raw[key]), DEVICE_VALUE_MAX);
      if (value) (device ??= {})[key] = value;
    }
  }
  return { kind, title, description, steps, source: input.source, device };
}

const SOURCE_WORD: Record<FeedbackSource, string> = { web: 'dsul web', ios: 'dsul iPhone' };

/** The issue's body: the words, the device, where it came from. Never who sent it. */
export function issueBody(report: FeedbackReport): string {
  const parts: string[] = [];
  if (report.description) parts.push(report.description);
  if (report.kind === 'bug' && report.steps) parts.push(`## Steps to reproduce\n\n${report.steps}`);
  if (report.device) {
    const line = DEVICE_KEYS.filter((k) => report.device?.[k])
      .map((k) => `${k}: ${report.device![k]}`)
      .join(' · ');
    if (line) parts.push(`<sub>${line.replace(/[<>]/g, '')}</sub>`);
  }
  parts.push(`---\n_Reported via ${SOURCE_WORD[report.source]}_`);
  return parts.join('\n\n');
}

export function issueLabels(kind: FeedbackKind, userId: string | null, internalUserId: string | undefined): string[] {
  const internal = !!userId && !!internalUserId && userId === internalUserId;
  return [kind === 'bug' ? 'bug' : 'enhancement', internal ? 'internal' : 'user-reported'];
}

type FileResult = { issueNumber: number } | { error: string };

/** Ask GitHub for the issue. Never throws: a failure is a short code for the row. */
export async function fileIssue(report: FeedbackReport, userId: string | null, env: FileEnv): Promise<FileResult> {
  if (!env.token) return { error: 'no_token' };
  try {
    const res = await env.fetch(`https://api.github.com/repos/${env.repo}/issues`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'dsul-app',
      },
      body: JSON.stringify({
        title: report.title,
        body: issueBody(report),
        labels: issueLabels(report.kind, userId, env.internalUserId),
      }),
    });
    if (res.status !== 201) {
      console.error('[feedback] GitHub refused the issue:', res.status);
      return { error: `github_${res.status}` };
    }
    const data = (await res.json()) as { number?: unknown };
    return typeof data.number === 'number' ? { issueNumber: data.number } : { error: 'github_bad_answer' };
  } catch (err) {
    console.error('[feedback] GitHub unreachable:', err instanceof Error ? err.name : 'error');
    return { error: 'github_unreachable' };
  }
}

/** Save, then file. "ok" means the report is kept somewhere, filed or not. */
export async function submitFeedback(
  store: FeedbackStore,
  env: FileEnv,
  report: FeedbackReport,
  reporter: Reporter,
  now: Date = new Date()
): Promise<SubmitResult> {
  if (reporter.userId) {
    try {
      const count = await store.recentCount(reporter.userId, new Date(now.getTime() - 60 * 60 * 1000));
      if (count >= HOURLY_LIMIT) return { ok: false, error: 'rate_limited' };
    } catch {
      // A count that can't be read never blocks a report.
    }
  }

  let saved: Insert;
  try {
    saved = await store.insert(report, reporter);
  } catch (err) {
    saved = { error: err instanceof Error ? err.message : 'insert_failed' };
  }

  if ('missing' in saved) {
    // Ahead of 094: the old order, so nothing changes until the migration lands.
    const filed = await fileIssue(report, reporter.userId, env);
    if ('error' in filed) return { ok: false, error: 'failed' };
    try {
      await store.insertLegacy(filed.issueNumber, report.kind, reporter);
    } catch {
      console.error('[feedback] legacy row not written');
    }
    return { ok: true, filed: true, issueNumber: filed.issueNumber };
  }

  const filed = await fileIssue(report, reporter.userId, env);

  if ('error' in saved) {
    console.error('[feedback] report not saved:', saved.error);
    // Not kept: only an issue makes it "sent".
    return 'error' in filed ? { ok: false, error: 'failed' } : { ok: true, filed: true, issueNumber: filed.issueNumber };
  }

  try {
    if ('error' in filed) await store.markFailed(saved.id, isPassingFailure(filed.error) ? 0 : 1, filed.error);
    else await store.markFiled(saved.id, filed.issueNumber);
  } catch {
    console.error('[feedback] row not updated after filing');
  }
  return 'error' in filed ? { ok: true, filed: false } : { ok: true, filed: true, issueNumber: filed.issueNumber };
}

/**
 * Failures that say nothing about the report: our token, GitHub down or
 * throttling, the network, a repo the token can't see (404). They never use up a try (an outage must not strand
 * a report), and they stop the batch, since the next row would meet the same.
 * Only a refusal of the report itself (a 422, say) counts toward MAX_ATTEMPTS.
 */
export function isPassingFailure(error: string): boolean {
  if (error === 'no_token' || error === 'github_unreachable') return true;
  const status = Number(error.replace('github_', ''));
  return status === 401 || status === 403 || status === 404 || status === 408 || status === 429 || status >= 500;
}

export interface RetrySummary {
  tried: number;
  filed: number;
}

/** The cron's tier: file what GitHub refused before. Never throws. */
export async function retryUnfiled(store: FeedbackStore, env: FileEnv): Promise<RetrySummary> {
  const summary: RetrySummary = { tried: 0, filed: 0 };
  if (!env.token) return summary;
  let rows: StoredReport[];
  try {
    rows = await store.listUnfiled(RETRY_BATCH);
  } catch {
    return summary;
  }
  for (const row of rows) {
    let claimed = false;
    try {
      claimed = await store.claim(row.id);
    } catch {
      claimed = false;
    }
    if (!claimed) continue; // another tick has it, or the read was stale
    summary.tried += 1;
    const filed = await fileIssue(row, row.userId, env);
    try {
      if ('error' in filed) {
        const passing = isPassingFailure(filed.error);
        await store.markFailed(row.id, passing ? row.attempts : row.attempts + 1, filed.error);
        if (passing) break;
      } else {
        await store.markFiled(row.id, filed.issueNumber);
        summary.filed += 1;
      }
    } catch {
      console.error('[feedback] row not updated on retry');
    }
  }
  return summary;
}

// ── Supabase ─────────────────────────────────────────────────────────────────

const TABLE = 'bug_reports';
const MISSING = new Set(['42703', 'PGRST204', '42P01', 'PGRST205']);

interface Row {
  id: string;
  supabase_user_id: string | null;
  report_type: string;
  title: string | null;
  description: string | null;
  steps: string | null;
  source: string | null;
  device: unknown;
  attempts: number | null;
}

/** The store over the service-role client: bug_reports has no policies. */
export function supabaseStore(service: SupabaseClient): FeedbackStore {
  return {
    async insert(report, reporter) {
      const { data, error } = await service
        .from(TABLE)
        .insert({
          supabase_user_id: reporter.userId,
          user_email: reporter.email,
          report_type: report.kind,
          title: report.title,
          description: report.description ?? null,
          steps: report.steps ?? null,
          source: report.source,
          device: report.device ?? null,
          // Claimed by this request, which files it next.
          filing_at: new Date().toISOString(),
        })
        .select('id')
        .single();
      if (error) return MISSING.has(error.code) ? { missing: true } : { error: error.code || 'insert_failed' };
      return { id: (data as { id: string }).id };
    },
    async insertLegacy(issueNumber, kind, reporter) {
      const { error } = await service.from(TABLE).insert({
        github_issue_number: issueNumber,
        supabase_user_id: reporter.userId,
        user_email: reporter.email,
        report_type: kind,
      });
      if (error) throw new Error(error.code);
    },
    async markFiled(id, issueNumber) {
      const { error } = await service
        .from(TABLE)
        .update({ github_issue_number: issueNumber, filed_at: new Date().toISOString(), last_error: null })
        .eq('id', id);
      if (error) throw new Error(error.code);
    },
    async markFailed(id, attempts, lastError) {
      const { error } = await service
        .from(TABLE)
        .update({ attempts, last_error: lastError, filing_at: null })
        .eq('id', id);
      if (error) throw new Error(error.code);
    },
    async claim(id) {
      const { data, error } = await service
        .from(TABLE)
        .update({ filing_at: new Date().toISOString() })
        .eq('id', id)
        .is('filing_at', null)
        .is('github_issue_number', null)
        .select('id');
      if (error) throw new Error(error.code);
      return (data ?? []).length === 1;
    },
    async recentCount(userId, since) {
      const { count, error } = await service
        .from(TABLE)
        .select('id', { count: 'exact', head: true })
        .eq('supabase_user_id', userId)
        .gte('created_at', since.toISOString());
      if (error) throw new Error(error.code);
      return count ?? 0;
    },
    async listUnfiled(limit) {
      const { data, error } = await service
        .from(TABLE)
        .select('id, supabase_user_id, report_type, title, description, steps, source, device, attempts')
        .is('github_issue_number', null)
        .not('title', 'is', null)
        .lt('attempts', MAX_ATTEMPTS)
        .is('filing_at', null)
        .order('created_at', { ascending: true })
        .limit(limit);
      if (error) throw new Error(error.code);
      return ((data ?? []) as Row[]).map((row) => ({
        id: row.id,
        userId: row.supabase_user_id,
        attempts: row.attempts ?? 0,
        kind: row.report_type === 'feature' ? 'feature' : 'bug',
        title: row.title ?? '',
        description: row.description ?? undefined,
        steps: row.steps ?? undefined,
        source: row.source === 'ios' ? 'ios' : 'web',
        device: row.device && typeof row.device === 'object' ? (row.device as DeviceInfo) : undefined,
      }));
    },
  };
}

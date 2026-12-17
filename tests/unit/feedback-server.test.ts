import { describe, expect, it, vi } from 'vitest';
import {
  HOURLY_LIMIT,
  issueBody,
  issueLabels,
  isPassingFailure,
  normalizeReport,
  retryUnfiled,
  submitFeedback,
  type FeedbackStore,
  type FileEnv,
  type StoredReport,
} from '@/lib/feedback-server';

function fakeStore(over: Partial<FeedbackStore> = {}): FeedbackStore & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    insert: vi.fn(async () => {
      calls.push('insert');
      return { id: 'r1' };
    }),
    insertLegacy: vi.fn(async () => {
      calls.push('legacy');
    }),
    markFiled: vi.fn(async (id: string, n: number) => {
      calls.push(`filed:${id}:${n}`);
    }),
    markFailed: vi.fn(async (id: string, attempts: number, err: string) => {
      calls.push(`failed:${id}:${attempts}:${err}`);
    }),
    recentCount: vi.fn(async () => 0),
    claim: vi.fn(async (id: string) => {
      calls.push(`claim:${id}`);
      return true;
    }),
    listUnfiled: vi.fn(async () => []),
    ...over,
  };
}

function env(status: number, number = 42): FileEnv & { fetch: ReturnType<typeof vi.fn> } {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ number }), { status }));
  return { token: 't', repo: 'o/r', internalUserId: 'kirby', fetch: fetch as unknown as typeof globalThis.fetch } as never;
}

const report = normalizeReport({ kind: 'bug', title: 'It broke', description: 'details', source: 'ios' })!;
const reporter = { userId: 'u1', email: 'a@b.c' };

describe('normalizeReport', () => {
  it('takes the first line of one box as the title', () => {
    const r = normalizeReport({ kind: 'bug', description: '  Leftovers opened twice \nwhen I came back\n', source: 'ios' });
    expect(r?.title).toBe('Leftovers opened twice');
    expect(r?.description).toBe('when I came back');
  });

  it('refuses a report with no words', () => {
    expect(normalizeReport({ kind: 'bug', title: '  ', description: '', source: 'web' })).toBeNull();
  });

  it('caps a long first line and keeps its words in the description', () => {
    const long = 'x'.repeat(300);
    const r = normalizeReport({ kind: 'feature', description: long, source: 'ios' })!;
    expect(r.title.length).toBe(200);
    expect(r.description).toBe(long);
    expect(r.kind).toBe('feature');
  });

  it('keeps only the known device keys, as short strings', () => {
    const r = normalizeReport({
      kind: 'bug',
      title: 't',
      device: { app: '1.0', os: 'iOS 27.1', email: 'leak@x.y', model: 'y'.repeat(100), build: 3 },
      source: 'ios',
    })!;
    expect(r.device).toEqual({ app: '1.0', os: 'iOS 27.1', model: 'y'.repeat(60) });
  });

  it('drops steps from an idea', () => {
    expect(normalizeReport({ kind: 'feature', title: 't', steps: '1. go', source: 'web' })!.steps).toBeUndefined();
  });
});

describe('the issue', () => {
  it('never carries who sent it', () => {
    const body = issueBody({ ...report, device: { app: '1.0', model: 'iPhone 17' } });
    expect(body).toContain('details');
    expect(body).toContain('app: 1.0 · model: iPhone 17');
    expect(body).toContain('dsul iPhone');
    expect(body).not.toContain('a@b.c');
    expect(body).not.toContain('u1');
  });

  it('labels Kirby internal and everyone else user-reported', () => {
    expect(issueLabels('bug', 'kirby', 'kirby')).toEqual(['bug', 'internal']);
    expect(issueLabels('feature', 'u1', 'kirby')).toEqual(['enhancement', 'user-reported']);
    expect(issueLabels('bug', null, undefined)).toEqual(['bug', 'user-reported']);
  });
});

describe('submitFeedback', () => {
  it('saves before it files, then notes the issue', async () => {
    const store = fakeStore();
    const e = env(201, 7);
    const result = await submitFeedback(store, e, report, reporter);
    expect(result).toEqual({ ok: true, filed: true, issueNumber: 7 });
    expect(store.calls).toEqual(['insert', 'filed:r1:7']);
    expect(e.fetch).toHaveBeenCalledWith('https://api.github.com/repos/o/r/issues', expect.anything());
  });

  it('keeps the report when GitHub refuses, and still says sent', async () => {
    const store = fakeStore();
    const result = await submitFeedback(store, env(401), report, reporter);
    expect(result).toEqual({ ok: true, filed: false });
    expect(store.calls).toEqual(['insert', 'failed:r1:0:github_401']);
  });

  it('keeps the report when there is no token at all', async () => {
    const store = fakeStore();
    const e = { ...env(201), token: undefined };
    expect(await submitFeedback(store, e, report, reporter)).toEqual({ ok: true, filed: false });
    expect(store.calls).toEqual(['insert', 'failed:r1:0:no_token']);
  });

  it('runs the old order ahead of 094', async () => {
    const store = fakeStore({ insert: vi.fn(async () => ({ missing: true as const })) });
    const result = await submitFeedback(store, env(201, 9), report, reporter);
    expect(result).toEqual({ ok: true, filed: true, issueNumber: 9 });
    expect(store.insertLegacy).toHaveBeenCalledWith(9, 'bug', reporter);
  });

  it('fails only when the report is kept nowhere', async () => {
    const store = fakeStore({ insert: vi.fn(async () => ({ error: 'boom' })) });
    expect(await submitFeedback(store, env(500), report, reporter)).toEqual({ ok: false, error: 'failed' });
    expect(await submitFeedback(store, env(201, 3), report, reporter)).toEqual({
      ok: true,
      filed: true,
      issueNumber: 3,
    });
  });

  it('caps an account at the hourly limit', async () => {
    const store = fakeStore({ recentCount: vi.fn(async () => HOURLY_LIMIT) });
    expect(await submitFeedback(store, env(201), report, reporter)).toEqual({ ok: false, error: 'rate_limited' });
    expect(store.insert).not.toHaveBeenCalled();
  });

  it('never counts a signed-out report', async () => {
    const store = fakeStore();
    await submitFeedback(store, env(201), report, { userId: null, email: null });
    expect(store.recentCount).not.toHaveBeenCalled();
  });
});

describe('retryUnfiled', () => {
  const row = (id: string, attempts = 1): StoredReport => ({ ...report, id, userId: 'u1', attempts });

  it('claims each row, then files it', async () => {
    const listUnfiled = vi.fn(async () => [row('a'), row('b')]);
    const store = fakeStore({ listUnfiled });
    expect(await retryUnfiled(store, env(201, 5))).toEqual({ tried: 2, filed: 2 });
    expect(listUnfiled).toHaveBeenCalledWith(5);
    expect(store.calls).toEqual(['claim:a', 'filed:a:5', 'claim:b', 'filed:b:5']);
  });

  it('never files a row it did not claim', async () => {
    const e = env(201, 5);
    const store = fakeStore({
      listUnfiled: vi.fn(async () => [row('a'), row('b')]),
      claim: vi.fn(async (id: string) => id === 'b'),
    });
    expect(await retryUnfiled(store, e)).toEqual({ tried: 1, filed: 1 });
    expect(e.fetch).toHaveBeenCalledTimes(1);
    expect(store.calls).toEqual(['filed:b:5']);
  });

  it('skips a row whose claim could not be written', async () => {
    const e = env(201);
    const store = fakeStore({
      listUnfiled: vi.fn(async () => [row('a')]),
      claim: vi.fn(async () => {
        throw new Error('blip');
      }),
    });
    expect(await retryUnfiled(store, e)).toEqual({ tried: 0, filed: 0 });
    expect(e.fetch).not.toHaveBeenCalled();
  });

  it('stops at a refused token without using up a try', async () => {
    const store = fakeStore({ listUnfiled: vi.fn(async () => [row('a', 2), row('b')]) });
    expect(await retryUnfiled(store, env(401))).toEqual({ tried: 1, filed: 0 });
    expect(store.calls).toEqual(['claim:a', 'failed:a:2:github_401']);
  });

  it('never uses up a try on an outage, and stops the batch', async () => {
    const store = fakeStore({ listUnfiled: vi.fn(async () => [row('a', 2), row('b')]) });
    await retryUnfiled(store, env(502));
    expect(store.calls).toEqual(['claim:a', 'failed:a:2:github_502']);
  });

  it('counts a refusal of the report itself as a try and goes on', async () => {
    const store = fakeStore({ listUnfiled: vi.fn(async () => [row('a', 2), row('b')]) });
    await retryUnfiled(store, env(422));
    expect(store.calls).toEqual(['claim:a', 'failed:a:3:github_422', 'claim:b', 'failed:b:2:github_422']);
  });

  it('tells passing failures from the report\'s own', () => {
    for (const e of ['no_token', 'github_unreachable', 'github_401', 'github_403', 'github_404', 'github_429', 'github_502'])
      expect(isPassingFailure(e)).toBe(true);
    for (const e of ['github_422', 'github_410', 'github_bad_answer']) expect(isPassingFailure(e)).toBe(false);
  });

  it('does nothing without a token, and survives a failed read', async () => {
    const store = fakeStore({ listUnfiled: vi.fn(async () => { throw new Error('x'); }) });
    expect(await retryUnfiled(store, { ...env(201), token: undefined })).toEqual({ tried: 0, filed: 0 });
    expect(await retryUnfiled(store, env(201))).toEqual({ tried: 0, filed: 0 });
  });
});

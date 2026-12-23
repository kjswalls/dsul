import { describe, expect, it } from 'vitest';
import { isTransientDbError } from '@/lib/db-errors';

describe('isTransientDbError', () => {
  it.each(['57014', '57P01', '57P03', '53300', '08006', '40001', '40P01', '55P03', 'PGRST000', 'PGRST003'])(
    'takes %s as the database being busy',
    (code) => expect(isTransientDbError({ code, message: 'x' })).toBe(true),
  );

  it.each(['23505', '23503', '23514', '42501', '42703', '22P02', 'P0001', 'PGRST116', 'PGRST202', 'PGRST301', '57P04'])(
    'takes %s as an answer',
    (code) => expect(isTransientDbError({ code, message: 'fetch failed' })).toBe(false),
  );

  it.each([
    [new TypeError('fetch failed')],
    [new TypeError('Failed to fetch')],
    [new TypeError('Load failed')],
    [{ code: '', message: 'TypeError: fetch failed' }],
    [{ message: '<!DOCTYPE html><title>522: Connection timed out</title>' }],
    [Object.assign(new Error('x'), { name: 'AbortError' })],
  ])('takes a request that got no answer as transient: %s', (err) => expect(isTransientDbError(err)).toBe(true));

  it.each([[null], [undefined], ['timeout'], [{}], [new Error('no row matched')]])(
    'does not guess about %s',
    (err) => expect(isTransientDbError(err)).toBe(false),
  );
});

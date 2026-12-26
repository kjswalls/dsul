import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIConnectionResponse, ModelConnectionView, OpenClawView } from '@/lib/ai-types';

/**
 * The iPhone's AI answer (`ai` in GET /api/app/planner): one yes or no, from
 * the web's own gate (lib/ai-registry.ts) over the same read GET
 * /api/ai/connection answers. Nothing about the key leaves, and a failed read
 * is null (the phone reads it as no), never a failed planner load.
 */

const h = vi.hoisted(() => ({
  readModelConnection: vi.fn(),
  readOpenClawStatus: vi.fn(),
  readAIHidden: vi.fn(),
  isReadable: vi.fn(() => true),
  loadEncryptionKey: vi.fn(() => ({ ok: true })),
}));

vi.mock('@/lib/ai-server/connections', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai-server/connections')>()),
  readModelConnection: h.readModelConnection,
  readOpenClawStatus: h.readOpenClawStatus,
  readAIHidden: h.readAIHidden,
  isReadable: h.isReadable,
}));
vi.mock('@/lib/ai-server/secret-box', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai-server/secret-box')>()),
  loadEncryptionKey: h.loadEncryptionKey,
}));

import { AiDbError } from '@/lib/ai-server/connections';
import { phoneAIFrom, phoneChatFrom, readPhoneChat } from '@/lib/ai-server/connection-answer';

const USER = '6f1c2a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b';
const NO_CLAW: OpenClawView = { gateway: false, agent: false, agentId: null };
const model = (over: Partial<ModelConnectionView> = {}): ModelConnectionView => ({
  provider: 'openai',
  model: 'gpt-x',
  baseUrl: null,
  authMethod: 'key',
  status: 'ok',
  problem: null,
  checkedAt: null,
  limitedUntil: null,
  modelLabel: null,
  ...over,
});
const answer = (over: Partial<AIConnectionResponse> = {}): AIConnectionResponse => ({
  available: true,
  model: null,
  openclaw: NO_CLAW,
  aiHidden: false,
  ...over,
});

describe('phoneChatFrom', () => {
  it('is yes with a working model', () => {
    expect(phoneChatFrom(answer({ model: model() }))).toBe(true);
  });

  it('is yes with only a paired OpenClaw gateway', () => {
    expect(phoneChatFrom(answer({ openclaw: { ...NO_CLAW, gateway: true } }))).toBe(true);
  });

  it('is no with nothing connected, a failing model, a model not yet picked, or only a pull agent key', () => {
    expect(phoneChatFrom(answer())).toBe(false);
    expect(phoneChatFrom(answer({ model: model({ status: 'failing' }) }))).toBe(false);
    expect(phoneChatFrom(answer({ model: model({ model: null }) }))).toBe(false);
    expect(phoneChatFrom(answer({ openclaw: { ...NO_CLAW, agent: true } }))).toBe(false);
  });

  it('is no when the account said "No AI, thanks", whatever is connected', () => {
    expect(phoneChatFrom(answer({ model: model(), openclaw: { ...NO_CLAW, gateway: true }, aiHidden: true }))).toBe(false);
  });

  it('is no when the server cannot hold keys', () => {
    expect(phoneChatFrom(answer({ available: false, model: model() }))).toBe(false);
  });
});

describe('phoneAIFrom', () => {
  it('names the model when it works, falling back to a server gateway, and no one under No AI', () => {
    expect(phoneAIFrom(answer({ model: model(), openclaw: { ...NO_CLAW, gateway: true } }))).toEqual({ chat: true, target: 'model', model: 'gpt-x' });
    expect(phoneAIFrom(answer({ model: model({ status: 'failing' }), openclaw: { ...NO_CLAW, gateway: true } }))).toEqual({
      chat: true,
      target: 'openclaw',
      model: null,
    });
    expect(phoneAIFrom(answer({ model: model(), aiHidden: true }))).toEqual({ chat: false, target: null, model: null });
  });
});

describe('the name the phone shows', () => {
  it('is the display name, never a raw id a name is known for', () => {
    const named = answer({ model: model({ provider: 'anthropic', model: 'claude-sonnet-4-5' }) });
    expect(phoneAIFrom(named).model).toBe('Claude Sonnet 4.5');
  });
});

describe('readPhoneChat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.loadEncryptionKey.mockReturnValue({ ok: true });
    h.readOpenClawStatus.mockResolvedValue(NO_CLAW);
    h.readAIHidden.mockResolvedValue(false);
    h.isReadable.mockReturnValue(true);
  });

  const row = {
    user_id: USER,
    provider: 'openai',
    model: 'gpt-x',
    base_url: null,
    auth_method: 'key',
    status: 'ok',
    last_error: null,
    checked_at: null,
    limited_until: null,
    model_meta: {},
    key_ciphertext: 'sealed',
  };

  it('answers yes and a name for a saved, readable, working model', async () => {
    h.readModelConnection.mockResolvedValue({ kind: 'row', row });
    const result = await readPhoneChat(USER);
    expect(result).toEqual({ chat: true, target: 'model', model: 'gpt-x' });
    expect(JSON.stringify(result)).not.toContain('sealed');
  });

  it('answers no for a key this deploy cannot open', async () => {
    h.readModelConnection.mockResolvedValue({ kind: 'row', row });
    h.isReadable.mockReturnValue(false);
    expect(await readPhoneChat(USER)).toEqual({ chat: false, target: null, model: null });
  });

  it('answers no for no connection', async () => {
    h.readModelConnection.mockResolvedValue({ kind: 'none' });
    expect(await readPhoneChat(USER)).toEqual({ chat: false, target: null, model: null });
  });

  it('never reads the model row without an encryption key, and still sees a gateway', async () => {
    h.loadEncryptionKey.mockReturnValue({ ok: false });
    h.readOpenClawStatus.mockResolvedValue({ ...NO_CLAW, gateway: true });
    expect(await readPhoneChat(USER)).toEqual({ chat: true, target: 'openclaw', model: null });
    expect(h.readModelConnection).not.toHaveBeenCalled();
  });

  it('answers null on a failed read, logging only the code', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.readModelConnection.mockRejectedValue(new AiDbError('read', 'XX000'));
    expect(await readPhoneChat(USER)).toBeNull();
    expect(warn.mock.calls.flat().join(' ')).toContain('XX000');
    warn.mockRestore();
  });
});

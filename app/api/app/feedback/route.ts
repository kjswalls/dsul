import { NextResponse } from 'next/server';
import { authenticateAppRequest } from '@/lib/app-auth';
import { createServiceClient } from '@/lib/supabase-service';
import { fileEnvFromProcess, normalizeReport, submitFeedback, supabaseStore } from '@/lib/feedback-server';

/**
 * POST /api/app/feedback: the iPhone's "Report a bug or share an idea".
 *
 * Body: { kind: "bug" | "feature", text: string, device?: { app, build, os, model, look, mode } }
 * The text's first line is the title, the rest the description (one box).
 *
 *   200 { ok: true, filed: boolean }   kept; filed says whether the issue exists yet
 *   400 invalid · 401 signed out · 429 rate_limited · 500 failed · 503 unavailable
 *
 * Bearer Supabase access token only (lib/app-auth.ts). The row is written with
 * the service role (bug_reports has no policies), only for the verified caller.
 * The email is not stored from here: the user id names the account.
 */
export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;

  let body: Record<string, unknown>;
  try {
    const raw: unknown = await req.json();
    if (!raw || typeof raw !== 'object') throw new Error();
    body = raw as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'invalid' }, { status: 400 });
  }
  const report = normalizeReport({ kind: body.kind, description: body.text, device: body.device, source: 'ios' });
  if (!report) return NextResponse.json({ error: 'invalid' }, { status: 400 });

  let service;
  try {
    service = createServiceClient();
  } catch {
    return NextResponse.json({ error: 'unavailable' }, { status: 503 });
  }
  const result = await submitFeedback(supabaseStore(service), fileEnvFromProcess(), report, {
    userId: auth.userId,
    email: null,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.error === 'rate_limited' ? 429 : 500 });
  }
  return NextResponse.json({ ok: true, filed: result.filed });
}

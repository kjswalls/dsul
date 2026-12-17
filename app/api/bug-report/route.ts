import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase-server';
import { createServiceClient } from '@/lib/supabase-service';
import { fileEnvFromProcess, normalizeReport, submitFeedback, supabaseStore } from '@/lib/feedback-server';

/**
 * POST /api/bug-report: the web dialog's door (components/bug-report).
 *
 * Body: { title: string, description?: string, steps?: string, type: "bug" | "feature" }
 *
 * Saved to bug_reports first, then filed as a GitHub issue; a refused issue is
 * filed later by the reminders cron (lib/feedback-server). Signed in or not.
 * The iPhone's door is /api/app/feedback.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'invalid' }, { status: 400 });
  }
  const report = normalizeReport({
    kind: body.type,
    title: body.title,
    description: body.description,
    steps: body.steps,
    source: 'web',
  });
  if (!report) return NextResponse.json({ error: 'title is required' }, { status: 400 });

  // Who sent it is optional: the dialog works signed out too.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let service;
  try {
    service = createServiceClient();
  } catch {
    return NextResponse.json({ error: 'unavailable' }, { status: 503 });
  }
  const result = await submitFeedback(supabaseStore(service), fileEnvFromProcess(), report, {
    userId: user?.id ?? null,
    email: user?.email ?? null,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.error === 'rate_limited' ? 429 : 500 });
  }
  return NextResponse.json(result.filed ? { ok: true, issueNumber: result.issueNumber } : { ok: true });
}

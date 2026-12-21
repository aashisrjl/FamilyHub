// @ts-nocheck — Deno runtime (Supabase Edge Functions)
import { withSupabase } from 'npm:@supabase/server';

/**
 * notify — push notifications to family members' phones (Expo push).
 *
 * Signed-in users only. Recipients are always members of the caller's own
 * family, resolved here; device tokens never leave the server.
 * Body: { title, body, targetIds?: string[], kind?: 'message'|'task'|'sos'|'ring'|'family', data? }
 */

const CHANNEL: Record<string, string> = {
  sos: 'familyhub-alarms',
  ring: 'familyhub-alarms',
};

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
    const userId = ctx.userClaims?.id;
    if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 });

    let body: any;
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const title = String(body?.title ?? '').slice(0, 100).trim();
    const text = String(body?.body ?? '').slice(0, 240).trim();
    if (!title) return Response.json({ error: 'title is required' }, { status: 400 });
    const kind = ['message', 'task', 'sos', 'ring', 'family'].includes(body?.kind) ? body.kind : 'family';

    const admin = ctx.supabaseAdmin;
    const { data: me } = await admin.from('profiles').select('family_id').eq('id', userId).maybeSingle();
    if (!me?.family_id) return Response.json({ ok: true, sent: 0, skipped: 'no family' });

    const { data: members } = await admin
      .from('profiles')
      .select('id, push_token')
      .eq('family_id', me.family_id)
      .neq('id', userId);

    const targets: string[] | null = Array.isArray(body?.targetIds) ? body.targetIds.map(String) : null;
    const tokens = (members ?? [])
      .filter((m) => !targets || targets.includes(m.id))
      .map((m) => m.push_token)
      .filter((t) => typeof t === 'string' && t.startsWith('ExponentPushToken'));

    if (tokens.length === 0) return Response.json({ ok: true, sent: 0 });

    const data = { ...(typeof body?.data === 'object' && body.data ? body.data : {}), kind };
    const messages = tokens.map((to) => ({
      to,
      title,
      body: text,
      data,
      sound: 'default',
      priority: kind === 'sos' || kind === 'ring' ? 'high' : 'default',
      channelId: CHANNEL[kind] ?? 'familyhub-updates',
      ...(kind === 'message' ? { threadId: 'chat' } : {}),
    }));

    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(messages),
    });
    return Response.json({ ok: res.ok, sent: tokens.length });
  }),
};

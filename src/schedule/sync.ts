// Connects the schedule store to the account: who is signed in decides whose schedule is shown, and the
// schedule is saved to / read from the account's row in the user_schedules table.
// Call startScheduleSync() once when the app starts.

import { AppState } from 'react-native';
import { supabase } from '../lib/supabase';
import {
  setCloudAdapter, bindScheduleAccount, bindScheduleDevice, unbindSchedule, syncSoon, flushScheduleSync,
  type CloudAdapter,
} from './store.ts';

export const supabaseScheduleAdapter: CloudAdapter = {
  async fetch(userId) {
    const { data, error } = await supabase.from('user_schedules').select('data, rev').eq('user_id', userId).limit(1);
    if (error) throw error;
    const row = data?.[0];
    return row ? { data: row.data, rev: Number(row.rev) } : null;
  },
  async insert(userId, doc) {
    const { error } = await supabase.from('user_schedules').insert({ user_id: userId, data: doc, rev: 1 });
    if (!error) return true;
    if (error.code === '23505') return false;          // another device saved first
    throw error;
  },
  async update(userId, doc, rev) {
    const { data, error } = await supabase.from('user_schedules')
      .update({ data: doc, rev: rev + 1 }).eq('user_id', userId).eq('rev', rev).select('rev');
    if (error) throw error;
    return (data?.length ?? 0) > 0;                    // none = the revision moved on: another device saved first
  },
};

let started = false;
export function startScheduleSync(): void {
  if (started) return;
  started = true;
  setCloudAdapter(supabaseScheduleAdapter);

  // Who is signed in right now (a saved sign-in is read from the phone, no network needed).
  supabase.auth.getSession()
    .then(({ data: { session } }) => { if (session?.user?.id) void bindScheduleAccount(session.user.id); else void bindScheduleDevice(); })
    .catch(() => { void bindScheduleDevice(); });

  // Signing in / out later. Never call the auth client inside this callback, so the work is moved off it.
  supabase.auth.onAuthStateChange((event, session) => {
    const uid = session?.user?.id ?? null;
    setTimeout(() => {
      if (event === 'SIGNED_IN' && uid) void bindScheduleAccount(uid);
      else if (event === 'SIGNED_OUT') void unbindSchedule();
    }, 0);
  });

  // Coming back to the app: pick up what another device saved. Leaving it: send what is not sent yet.
  AppState.addEventListener('change', state => {
    if (state === 'active') syncSoon();
    else void flushScheduleSync(2500);
  });
}

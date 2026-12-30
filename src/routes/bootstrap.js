/**
 * Bootstrap route: everything the app needs on load, in one request.
 * Avoids many concurrent browser requests through the tunnel/proxy.
 */
import { Router } from 'express';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { linksReady } from '../services/links.js';
import { visibleTo } from '../services/inbox.js';
import { safeSettings } from './settings.js';

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  const uid = req.user.userId;
  const LIMIT = 1000;
  const q = (table, select = '*') => supabase.from(table).select(select, { count: 'exact' }).eq('user_id', uid);

  const [leads, contacts, properties, deals, openTasks, doneTasks, activities, settings, profile, links, unread] = await Promise.all([
    q('leads').order('created_at', { ascending: false }).limit(LIMIT),
    q('contacts').order('created_at', { ascending: false }).limit(LIMIT),
    q('properties').order('created_at', { ascending: false }).limit(LIMIT),
    q('deals', `*, properties (id, title, area, price), contacts (id, name, email, phone)`)
      .order('created_at', { ascending: false }).limit(LIMIT),
    // Open tasks are loaded on their own so finished ones can never push them out
    q('tasks', `*, contacts (id, name), deals (id, title, property_id)`)
      .in('status', ['pending', 'in_progress'])
      .order('due_date', { ascending: true }).order('due_time', { ascending: true }).limit(LIMIT),
    q('tasks', `*, contacts (id, name), deals (id, title, property_id)`)
      .eq('status', 'completed').order('completed_at', { ascending: false }).limit(50),
    q('activities').order('created_at', { ascending: false }).limit(50),
    supabase.from('settings').select('*').eq('user_id', uid).maybeSingle(),
    supabase.from('profiles').select('*').eq('id', uid).maybeSingle(),
    linksReady(),
    visibleTo(supabase.from('conversations').select('last_message_at', { count: 'exact' }).gt('unread_count', 0), req.user)
      .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1)
  ]);

  const failed = [leads, contacts, properties, deals, openTasks, doneTasks, activities, profile].find((r) => r.error);
  if (failed) {
    return res.status(400).json({ success: false, error: { message: failed.error.message } });
  }
  if (!profile.data) {
    return res.status(404).json({ success: false, error: { message: 'User not found' } });
  }

  let settingsData = settings.data;
  if (!settingsData) {
    const created = await supabase.from('settings').upsert({ user_id: uid }, { onConflict: 'user_id' }).select().maybeSingle();
    settingsData = created.data || {};
  }

  const p = profile.data;
  res.json({
    success: true,
    data: {
      leads: leads.data,
      contacts: contacts.data,
      properties: properties.data,
      deals: deals.data,
      tasks: [...openTasks.data, ...doneTasks.data],
      activities: activities.data,
      settings: safeSettings(settingsData),
      // Full totals, so the app can say when it is showing only the newest records
      totals: {
        leads: leads.count, contacts: contacts.count, properties: properties.count,
        deals: deals.count, tasks: openTasks.count
      },
      // The app must still open if this one fails, so it is not in the check above
      unread: { count: unread.count || 0, at: unread.data?.[0]?.last_message_at || null },
      features: { links },
      me: {
        id: p.id, email: p.email, fullName: p.full_name, phone: p.phone, role: req.user.role,
        agency: p.agency, licenseNumber: p.license_number, avatarUrl: p.avatar_url
      }
    }
  });
}));

export default router;

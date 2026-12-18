/**
 * Bootstrap route: everything the app needs on load, in one request.
 * Avoids many concurrent browser requests through the tunnel/proxy.
 */
import { Router } from 'express';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  const uid = req.user.userId;
  const LIMIT = 200;
  const q = (table, select = '*') => supabase.from(table).select(select).eq('user_id', uid);

  const [leads, contacts, properties, deals, tasks, activities, settings, profile] = await Promise.all([
    q('leads').order('created_at', { ascending: false }).limit(LIMIT),
    q('contacts').order('created_at', { ascending: false }).limit(LIMIT),
    q('properties').order('created_at', { ascending: false }).limit(LIMIT),
    q('deals', `*, properties (id, title, area, price), contacts (id, name, email, phone)`)
      .order('created_at', { ascending: false }).limit(LIMIT),
    q('tasks', `*, contacts (id, name), deals (id, title, property_id)`)
      .order('due_date', { ascending: true }).order('due_time', { ascending: true }).limit(LIMIT),
    q('activities').order('created_at', { ascending: false }).limit(20),
    supabase.from('settings').select('*').eq('user_id', uid).maybeSingle(),
    supabase.from('profiles').select('*').eq('id', uid).maybeSingle()
  ]);

  const failed = [leads, contacts, properties, deals, tasks, activities, profile].find((r) => r.error);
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
      tasks: tasks.data,
      activities: activities.data,
      settings: settingsData,
      me: {
        id: p.id, email: p.email, fullName: p.full_name, phone: p.phone, role: req.user.role,
        agency: p.agency, licenseNumber: p.license_number, avatarUrl: p.avatar_url
      }
    }
  });
}));

export default router;

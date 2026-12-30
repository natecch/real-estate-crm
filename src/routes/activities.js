/**
 * Activity history routes
 */

import { Router } from 'express';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { checkLinks, isUuid, linksReady, logActivity } from '../services/links.js';

const router = Router();
router.use(authenticate);

const LOGGABLE = ['call', 'email', 'meeting', 'viewing', 'whatsapp', 'note'];
const NOT_READY = 'History needs the database update 002_link_people.sql';

const fail = (res, status, message) => res.status(status).json({ success: false, error: { message } });

/**
 * @route   GET /api/activities?leadId=&contactId=&dealId=
 * @desc    History of one person or deal, newest first. A person's history includes their deals.
 */
router.get('/', asyncHandler(async (req, res) => {
  const { leadId, contactId, dealId } = req.query;
  const ids = [leadId, contactId, dealId].filter(Boolean);
  if (!ids.length || !ids.every(isUuid)) return fail(res, 400, 'Choose a lead, contact or deal');
  if (!(await linksReady())) return fail(res, 409, NOT_READY);

  const uid = req.user.userId;
  const person = [leadId && `lead_id.eq.${leadId}`, contactId && `contact_id.eq.${contactId}`].filter(Boolean);
  const any = [...person];
  if (dealId) any.push(`deal_id.eq.${dealId}`);
  if (person.length) {
    const { data: deals } = await supabase.from('deals').select('id').eq('user_id', uid).or(person.join(','));
    if (deals?.length) any.push(`deal_id.in.(${deals.map((d) => d.id).join(',')})`);
  }

  const { data, error } = await supabase
    .from('activities')
    .select('*')
    .eq('user_id', uid)
    .or(any.join(','))
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return fail(res, 400, error.message);
  res.json({ success: true, data });
}));

/**
 * @route   POST /api/activities
 * @desc    Log a call, note, message or meeting against a person or deal
 */
router.post('/', asyncHandler(async (req, res) => {
  const { type, description, leadId, contactId, dealId } = req.body;
  if (!LOGGABLE.includes(type)) return fail(res, 400, 'Unknown activity type');
  if (!leadId && !contactId && !dealId) return fail(res, 400, 'Choose a lead, contact or deal');
  if (type === 'note' && !String(description || '').trim()) return fail(res, 400, 'Write a note first');
  if (!(await linksReady())) return fail(res, 409, NOT_READY);

  const uid = req.user.userId;
  const bad = await checkLinks(uid, { leadId, contactId, dealId });
  if (bad) return fail(res, 400, bad);

  const titles = { call: 'Call logged', email: 'Email logged', meeting: 'Meeting logged', viewing: 'Viewing logged', whatsapp: 'WhatsApp logged', note: 'Note' };
  const { data, error } = await logActivity(uid, {
    type, title: titles[type], description: String(description || '').trim() || null, leadId, contactId, dealId
  });
  if (error) return fail(res, 400, error.message);

  // Everything except a note means we were in touch with this contact
  if (contactId && type !== 'note') {
    await supabase.from('contacts').update({ last_contact_at: new Date().toISOString() }).eq('id', contactId).eq('user_id', uid);
  }
  res.status(201).json({ success: true, data });
}));

export default router;

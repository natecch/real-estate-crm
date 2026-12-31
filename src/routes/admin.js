/**
 * Admin routes (admin role only)
 */
import { Router } from 'express';
import { supabaseAdmin } from '../services/supabase.js';
import { authenticate, authorize, invalidateProfileCache } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { isUuid } from '../services/links.js';
import { FIELDS, checkKeys, describeKeys, removeKeys, saveKeys } from '../services/whatsappKeys.js';

const router = Router();

// authenticate loads the live role from the database; authorize checks it
router.use(authenticate, authorize('admin'));

const ROLES = ['agent', 'senior_agent', 'team_leader', 'manager', 'admin'];
const TABLES = ['leads', 'contacts', 'properties', 'deals', 'tasks'];

const countByUser = async (table) => {
  const { data, error } = await supabaseAdmin.from(table).select('user_id').limit(100000);
  if (error) throw error;
  const counts = {};
  for (const row of data) counts[row.user_id] = (counts[row.user_id] || 0) + 1;
  return counts;
};

/**
 * @route   GET /api/admin/overview
 * @desc    Totals plus every user with their record counts
 */
router.get('/overview', asyncHandler(async (req, res) => {
  const { data: profiles, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .order('created_at', { ascending: true });

  if (error) {
    return res.status(400).json({ success: false, error: { message: error.message } });
  }

  const perTable = {};
  for (const t of TABLES) perTable[t] = await countByUser(t);

  const users = profiles.map((p) => ({
    id: p.id,
    email: p.email,
    fullName: p.full_name,
    phone: p.phone,
    agency: p.agency,
    role: p.role,
    isActive: p.is_active !== false,
    createdAt: p.created_at,
    counts: Object.fromEntries(TABLES.map((t) => [t, perTable[t][p.id] || 0]))
  }));

  const totals = { users: users.length, activeUsers: users.filter((u) => u.isActive).length };
  for (const t of TABLES) totals[t] = Object.values(perTable[t]).reduce((a, b) => a + b, 0);

  res.json({ success: true, data: { totals, users, roles: ROLES } });
}));

/**
 * @route   PUT /api/admin/users/:id
 * @desc    Change a user's role and/or active status
 */
router.put('/users/:id', asyncHandler(async (req, res) => {
  const { role, isActive } = req.body;
  const updates = {};

  if (role !== undefined) {
    if (!ROLES.includes(role)) {
      return res.status(400).json({ success: false, error: { message: 'Invalid role' } });
    }
    updates.role = role;
  }
  if (isActive !== undefined) updates.is_active = Boolean(isActive);

  if (!Object.keys(updates).length) {
    return res.status(400).json({ success: false, error: { message: 'Nothing to update' } });
  }

  // Prevent locking yourself out
  if (req.params.id === req.user.userId) {
    if (updates.role && updates.role !== 'admin') {
      return res.status(400).json({ success: false, error: { message: 'You cannot remove your own admin role' } });
    }
    if (updates.is_active === false) {
      return res.status(400).json({ success: false, error: { message: 'You cannot deactivate your own account' } });
    }
  }

  const { data, error } = await supabaseAdmin
    .from('profiles')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', req.params.id)
    .select()
    .maybeSingle();

  if (error) {
    return res.status(400).json({ success: false, error: { message: error.message } });
  }
  if (!data) {
    return res.status(404).json({ success: false, error: { message: 'User not found' } });
  }

  invalidateProfileCache(req.params.id);
  res.json({ success: true, data: { id: data.id, role: data.role, isActive: data.is_active !== false } });
}));

/**
 * @route   POST /api/admin/users
 * @desc    Create a user (public signup is closed)
 */
router.post('/users', asyncHandler(async (req, res) => {
  const { email, password, fullName, role = 'agent' } = req.body;

  if (!email || !password || password.length < 8) {
    return res.status(400).json({ success: false, error: { message: 'Email and a password of at least 8 characters are required' } });
  }
  if (!ROLES.includes(role)) {
    return res.status(400).json({ success: false, error: { message: 'Invalid role' } });
  }

  const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { full_name: fullName }
  });
  if (authError) {
    return res.status(400).json({ success: false, error: { message: authError.message } });
  }

  const { error: profileError } = await supabaseAdmin
    .from('profiles')
    .upsert({ id: authData.user.id, email, full_name: fullName, role });
  if (profileError) {
    return res.status(400).json({ success: false, error: { message: profileError.message } });
  }

  await supabaseAdmin
    .from('settings')
    .upsert({ user_id: authData.user.id }, { onConflict: 'user_id', ignoreDuplicates: true });

  res.status(201).json({ success: true, data: { id: authData.user.id, email, role } });
}));

const fail = (res, status, message) => res.status(status).json({ success: false, error: { message } });

async function findUser(id) {
  if (!isUuid(id)) return null;
  const { data, error } = await supabaseAdmin.from('profiles').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * @route   POST /api/admin/users/:id/password
 * @desc    Set a new password for another user (sessions already open stay signed in)
 */
router.post('/users/:id/password', asyncHandler(async (req, res) => {
  const { password } = req.body;
  if (typeof password !== 'string' || password.length < 8) {
    return fail(res, 400, 'Password must be at least 8 characters');
  }
  if (req.params.id === req.user.userId) {
    return fail(res, 400, 'Change your own password in Settings');
  }
  if (!(await findUser(req.params.id))) return fail(res, 404, 'User not found');

  const { error } = await supabaseAdmin.auth.admin.updateUserById(req.params.id, { password });
  if (error) return fail(res, 400, error.message);
  res.json({ success: true, message: 'Password reset' });
}));

// Deleting an account empties user_id on these, and rows without an owner are shown to nobody,
// so they are handed to someone else first. Sent messages keep no sender: the new owner didn't write them.
const OWNED = ['leads', 'contacts', 'properties', 'deals', 'tasks', 'activities', 'conversations'];

async function moveRecords(from, to) {
  for (const table of OWNED) {
    const { error } = await supabaseAdmin.from(table).update({ user_id: to }).eq('user_id', from);
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  // One template name per user: skip those the new owner already has
  const names = async (id) => {
    const { data, error } = await supabaseAdmin.from('whatsapp_templates').select('id, name').eq('user_id', id);
    if (error) throw new Error(`whatsapp_templates: ${error.message}`);
    return data;
  };
  const taken = new Set((await names(to)).map((t) => t.name));
  const ids = (await names(from)).filter((t) => !taken.has(t.name)).map((t) => t.id);
  if (ids.length) {
    const { error } = await supabaseAdmin.from('whatsapp_templates').update({ user_id: to }).in('id', ids);
    if (error) throw new Error(`whatsapp_templates: ${error.message}`);
  }
}

/**
 * @route   POST /api/admin/users/:id/remove
 * @desc    Give a user's records to someone else, then delete the account for good
 */
router.post('/users/:id/remove', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { transferTo } = req.body;

  if (id === req.user.userId) return fail(res, 400, 'You cannot remove your own account');
  if (id === transferTo) return fail(res, 400, 'Choose someone else to receive the records');
  if (!(await findUser(id))) return fail(res, 404, 'User not found');
  const receiver = await findUser(transferTo);
  if (!receiver || receiver.is_active === false) {
    return fail(res, 400, 'Choose an active user to receive the records');
  }

  // Disabled first, so nothing new is saved while the records move. Every step can be repeated.
  const off = await supabaseAdmin.from('profiles').update({ is_active: false }).eq('id', id);
  if (off.error) return fail(res, 400, off.error.message);
  invalidateProfileCache(id);

  try {
    await moveRecords(id, transferTo);
    const { error } = await supabaseAdmin.auth.admin.deleteUser(id);
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error('Remove user failed:', e.message);
    return fail(res, 500, 'The account was deactivated but not removed, and some records may already have moved. Please try again.');
  }

  invalidateProfileCache(id);
  res.json({ success: true, message: 'User removed' });
}));

/**
 * @route   GET /api/admin/whatsapp
 * @desc    Which WhatsApp keys are set, and where. Never returns the secrets.
 */
router.get('/whatsapp', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await describeKeys() });
}));

/**
 * @route   PUT /api/admin/whatsapp
 * @desc    Save WhatsApp keys. Blank fields keep their saved value.
 */
router.put('/whatsapp', asyncHandler(async (req, res) => {
  const input = {};
  for (const field of FIELDS) {
    const v = req.body[field];
    const text = typeof v === 'string' ? v.trim() : v;
    if (text !== undefined && text !== null && text !== '') input[field] = text;
  }
  if (!Object.keys(input).length) return fail(res, 400, 'Enter at least one key');
  const problem = checkKeys(input);
  if (problem) return fail(res, 400, problem);

  await saveKeys(input, req.user.userId);
  res.json({ success: true, data: await describeKeys() });
}));

/**
 * @route   DELETE /api/admin/whatsapp
 * @desc    Remove the keys saved in the CRM. Any set on the server are used again.
 */
router.delete('/whatsapp', asyncHandler(async (req, res) => {
  await removeKeys();
  res.json({ success: true, data: await describeKeys() });
}));

export default router;

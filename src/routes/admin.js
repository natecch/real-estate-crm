/**
 * Admin routes (admin role only)
 */
import { Router } from 'express';
import { supabaseAdmin } from '../services/supabase.js';
import { authenticate, authorize, invalidateProfileCache } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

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

export default router;

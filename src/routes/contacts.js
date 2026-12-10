/**
 * Contacts routes
 */

import { Router } from 'express';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);

/**
 * @route   GET /api/contacts
 * @desc    Get all contacts
 */
router.get('/', asyncHandler(async (req, res) => {
  const { type, search, page = 1, limit = 50 } = req.query;
  
  let query = supabase
    .from('contacts')
    .select('*', { count: 'exact' })
    .eq('user_id', req.user.userId)
    .order('created_at', { ascending: false });

  if (type) query = query.eq('type', type);
  if (search) {
    query = query.or(`name.ilike.%${search}%,email.ilike.%${search}%,phone.ilike.%${search}%`);
  }

  const offset = (page - 1) * limit;
  query = query.range(offset, offset + limit - 1);

  const { data, error, count } = await query;

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({
    success: true,
    data,
    pagination: {
      page: parseInt(page),
      limit: parseInt(limit),
      total: count,
      pages: Math.ceil(count / limit)
    }
  });
}));

/**
 * @route   GET /api/contacts/:id
 * @desc    Get single contact
 */
router.get('/:id', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('contacts')
    .select(`
      *,
      leads (*),
      deals (*)
    `)
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .single();

  if (error || !data) {
    return res.status(404).json({
      success: false,
      error: { message: 'Contact not found' }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   POST /api/contacts
 * @desc    Create contact
 */
router.post('/', asyncHandler(async (req, res) => {
  const { name, email, phone, type, company, tags, notes } = req.body;

  if (!name) {
    return res.status(400).json({
      success: false,
      error: { message: 'Name is required' }
    });
  }

  const { data, error } = await supabase
    .from('contacts')
    .insert({
      user_id: req.user.userId,
      name,
      email,
      phone,
      type,
      company,
      tags: tags || [],
      notes
    })
    .select()
    .single();

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.status(201).json({ success: true, data });
}));

/**
 * @route   PUT /api/contacts/:id
 * @desc    Update contact
 */
router.put('/:id', asyncHandler(async (req, res) => {
  // Only allow known columns (never user_id, id, etc.)
  const allowed = ['name', 'email', 'phone', 'type', 'company', 'tags', 'notes'];
  const dbUpdates = {};
  allowed.forEach((k) => { if (req.body[k] !== undefined) dbUpdates[k] = req.body[k]; });

  const { data, error } = await supabase
    .from('contacts')
    .update(dbUpdates)
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .select()
    .single();

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  if (!data) {
    return res.status(404).json({
      success: false,
      error: { message: 'Contact not found' }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   DELETE /api/contacts/:id
 * @desc    Delete contact
 */
router.delete('/:id', asyncHandler(async (req, res) => {
  const { error } = await supabase
    .from('contacts')
    .delete()
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId);

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, message: 'Contact deleted' });
}));

/**
 * @route   POST /api/contacts/import
 * @desc    Import contacts from CSV
 */
router.post('/import', asyncHandler(async (req, res) => {
  const { contacts } = req.body;

  if (!Array.isArray(contacts) || contacts.length === 0) {
    return res.status(400).json({
      success: false,
      error: { message: 'Contacts array is required' }
    });
  }

  const contactsToInsert = contacts.map(c => ({
    user_id: req.user.userId,
    name: c.name || c.Name,
    email: c.email || c.Email,
    phone: c.phone || c.Phone,
    type: c.type || c.Type || 'buyer',
    company: c.company || c.Company,
    tags: c.tags ? c.tags.split(',') : []
  }));

  const { data, error } = await supabase
    .from('contacts')
    .insert(contactsToInsert)
    .select();

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.status(201).json({
    success: true,
    data,
    message: `${data.length} contacts imported`
  });
}));

export default router;

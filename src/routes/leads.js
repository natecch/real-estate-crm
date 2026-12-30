/**
 * Leads routes
 */

import { Router } from 'express';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { linksReady, logActivity } from '../services/links.js';

const router = Router();

// All routes require authentication
router.use(authenticate);

/**
 * @route   GET /api/leads
 * @desc    Get all leads for user
 */
router.get('/', asyncHandler(async (req, res) => {
  const { type, status, search, page = 1, limit = 50 } = req.query;
  
  let query = supabase
    .from('leads')
    .select('*', { count: 'exact' })
    .eq('user_id', req.user.userId)
    .order('created_at', { ascending: false });

  // Filters
  if (type) query = query.eq('type', type);
  if (status) query = query.eq('status', status);
  if (search) {
    query = query.or(`name.ilike.%${search}%,email.ilike.%${search}%,phone.ilike.%${search}%`);
  }

  // Pagination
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
 * @route   GET /api/leads/:id
 * @desc    Get single lead
 */
router.get('/:id', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('leads')
    .select('*')
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .single();

  if (error || !data) {
    return res.status(404).json({
      success: false,
      error: { message: 'Lead not found' }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   POST /api/leads
 * @desc    Create new lead
 */
router.post('/', asyncHandler(async (req, res) => {
  const { name, email, phone, type, source, budget, preferredArea, property, askingPrice, notes, tags } = req.body;

  if (!name || !type) {
    return res.status(400).json({
      success: false,
      error: { message: 'Name and type are required' }
    });
  }

  const { data, error } = await supabase
    .from('leads')
    .insert({
      user_id: req.user.userId,
      name,
      email,
      phone,
      type,
      source,
      budget,
      preferred_area: preferredArea,
      property,
      asking_price: askingPrice,
      notes,
      tags: tags || []
    })
    .select()
    .single();

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  // Log activity
  await logActivity(req.user.userId, {
    type: 'lead_created',
    title: 'New lead created',
    description: `Lead "${name}" added as ${type}`,
    metadata: { lead_id: data.id },
    leadId: data.id
  });

  res.status(201).json({ success: true, data });
}));

/**
 * @route   PUT /api/leads/:id
 * @desc    Update lead
 */
router.put('/:id', asyncHandler(async (req, res) => {
  const updates = req.body;
  
  // Convert camelCase to snake_case
  const dbUpdates = {};
  if (updates.name) dbUpdates.name = updates.name;
  if (updates.email !== undefined) dbUpdates.email = updates.email;
  if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
  if (updates.type) dbUpdates.type = updates.type;
  if (updates.status) dbUpdates.status = updates.status;
  if (updates.source !== undefined) dbUpdates.source = updates.source;
  if (updates.budget !== undefined) dbUpdates.budget = updates.budget;
  if (updates.preferredArea !== undefined) dbUpdates.preferred_area = updates.preferredArea;
  if (updates.property !== undefined) dbUpdates.property = updates.property;
  if (updates.askingPrice !== undefined) dbUpdates.asking_price = updates.askingPrice;
  if (updates.notes !== undefined) dbUpdates.notes = updates.notes;
  if (updates.tags) dbUpdates.tags = updates.tags;

  const { data, error } = await supabase
    .from('leads')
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
      error: { message: 'Lead not found' }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   DELETE /api/leads/:id
 * @desc    Delete lead
 */
router.delete('/:id', asyncHandler(async (req, res) => {
  const { error } = await supabase
    .from('leads')
    .delete()
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId);

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, message: 'Lead deleted' });
}));

/**
 * @route   POST /api/leads/:id/convert
 * @desc    Convert lead to contact
 */
router.post('/:id/convert', asyncHandler(async (req, res) => {
  // Get lead
  const { data: lead, error: leadError } = await supabase
    .from('leads')
    .select('*')
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .single();

  if (leadError || !lead) {
    return res.status(404).json({
      success: false,
      error: { message: 'Lead not found' }
    });
  }

  if (lead.status === 'converted') {
    return res.status(409).json({
      success: false,
      error: { message: 'This lead is already a contact' }
    });
  }

  // Create contact
  const { data: contact, error: contactError } = await supabase
    .from('contacts')
    .insert({
      user_id: req.user.userId,
      lead_id: lead.id,
      name: lead.name,
      email: lead.email,
      phone: lead.phone,
      type: lead.type,
      tags: lead.tags
    })
    .select()
    .single();

  if (contactError) {
    return res.status(400).json({
      success: false,
      error: { message: contactError.message }
    });
  }

  // Update lead status
  await supabase
    .from('leads')
    .update({ status: 'converted' })
    .eq('id', lead.id);

  // The lead's tasks and deals follow them to the new contact
  if (await linksReady()) {
    await Promise.all(['tasks', 'deals'].map((table) => supabase
      .from(table)
      .update({ contact_id: contact.id })
      .eq('user_id', req.user.userId)
      .eq('lead_id', lead.id)
      .is('contact_id', null)));
  }

  res.json({ success: true, data: contact });
}));

export default router;

/**
 * Deals (Pipeline) routes
 */

import { Router } from 'express';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { checkLinks, logActivity } from '../services/links.js';

const router = Router();
router.use(authenticate);

/**
 * @route   GET /api/deals
 * @desc    Get all deals
 */
router.get('/', asyncHandler(async (req, res) => {
  const { stage, page = 1, limit = 50 } = req.query;
  
  let query = supabase
    .from('deals')
    .select(`
      *,
      properties (id, title, area, price),
      contacts (id, name, email, phone)
    `, { count: 'exact' })
    .eq('user_id', req.user.userId)
    .order('created_at', { ascending: false });

  if (stage) query = query.eq('stage', stage);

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
 * @route   GET /api/deals/pipeline
 * @desc    Get deals grouped by stage (Kanban view)
 */
router.get('/pipeline', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('deals')
    .select(`
      *,
      properties (id, title, area, price),
      contacts (id, name, email, phone)
    `)
    .eq('user_id', req.user.userId)
    .order('created_at', { ascending: false });

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  // Group by stage
  const pipeline = {
    new: data.filter(d => d.stage === 'new'),
    qualified: data.filter(d => d.stage === 'qualified'),
    viewing: data.filter(d => d.stage === 'viewing'),
    negotiation: data.filter(d => d.stage === 'negotiation'),
    won: data.filter(d => d.stage === 'won'),
    lost: data.filter(d => d.stage === 'lost')
  };

  const stats = {
    totalDeals: data.length,
    totalValue: data.reduce((sum, d) => sum + (d.value || 0), 0),
    byStage: Object.keys(pipeline).map(stage => ({
      stage,
      count: pipeline[stage].length,
      value: pipeline[stage].reduce((sum, d) => sum + (d.value || 0), 0)
    }))
  };

  res.json({ success: true, data: pipeline, stats });
}));

/**
 * @route   GET /api/deals/:id
 * @desc    Get single deal
 */
router.get('/:id', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('deals')
    .select(`
      *,
      properties (*),
      contacts (*),
      tasks (*)
    `)
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .single();

  if (error || !data) {
    return res.status(404).json({
      success: false,
      error: { message: 'Deal not found' }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   POST /api/deals
 * @desc    Create deal
 */
router.post('/', asyncHandler(async (req, res) => {
  const {
    propertyId, contactId, title, stage, value, commissionRate,
    probability, notes, expectedCloseDate, leadId
  } = req.body;

  const bad = await checkLinks(req.user.userId, { leadId, contactId, propertyId });
  if (bad) {
    return res.status(400).json({ success: false, error: { message: bad } });
  }

  const { data, error } = await supabase
    .from('deals')
    .insert({
      user_id: req.user.userId,
      property_id: propertyId,
      contact_id: contactId,
      title,
      stage: stage || 'new',
      value,
      commission_rate: commissionRate ?? 2.5,
      probability: probability ?? 20,
      notes,
      expected_close_date: expectedCloseDate,
      ...(stage === 'won' && { closed_at: new Date().toISOString() }),
      ...(leadId && { lead_id: leadId })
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
    type: 'deal_created',
    title: 'New deal created',
    description: title || `Deal created with value ${value}`,
    metadata: { deal_id: data.id, value, stage },
    leadId: data.lead_id, contactId: data.contact_id, dealId: data.id
  });

  res.status(201).json({ success: true, data });
}));

/**
 * @route   PUT /api/deals/:id
 * @desc    Update deal
 */
router.put('/:id', asyncHandler(async (req, res) => {
  const updates = req.body;
  const bad = await checkLinks(req.user.userId, updates);
  if (bad) {
    return res.status(400).json({ success: false, error: { message: bad } });
  }

  const oldDeal = await supabase
    .from('deals')
    .select('stage')
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .single();

  // Convert camelCase to snake_case
  const dbUpdates = {};
  if (updates.stage) dbUpdates.stage = updates.stage;
  if (updates.value !== undefined) dbUpdates.value = updates.value;
  if (updates.commissionRate !== undefined) dbUpdates.commission_rate = updates.commissionRate;
  if (updates.probability !== undefined) dbUpdates.probability = updates.probability;
  if (updates.notes !== undefined) dbUpdates.notes = updates.notes;
  if (updates.expectedCloseDate !== undefined) dbUpdates.expected_close_date = updates.expectedCloseDate;
  if (updates.title !== undefined) dbUpdates.title = updates.title;
  if (updates.contactId !== undefined) dbUpdates.contact_id = updates.contactId || null;
  if (updates.propertyId !== undefined) dbUpdates.property_id = updates.propertyId || null;
  if (updates.leadId !== undefined) dbUpdates.lead_id = updates.leadId || null;

  // closed_at follows the move into or out of won. Editing a won deal keeps its date.
  if (updates.stage && updates.stage !== oldDeal.data?.stage) {
    dbUpdates.closed_at = updates.stage === 'won' ? new Date().toISOString() : null;
  }

  const { data, error } = await supabase
    .from('deals')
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
      error: { message: 'Deal not found' }
    });
  }

  // Log stage change
  if (updates.stage && oldDeal.data?.stage !== updates.stage) {
    await logActivity(req.user.userId, {
      type: updates.stage === 'won' ? 'deal_won' : 'deal_stage_change',
      title: updates.stage === 'won' ? 'Deal won!' : 'Deal stage updated',
      description: `Stage changed from ${oldDeal.data?.stage} to ${updates.stage}`,
      metadata: { deal_id: data.id, old_stage: oldDeal.data?.stage, new_stage: updates.stage },
      leadId: data.lead_id, contactId: data.contact_id, dealId: data.id
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   DELETE /api/deals/:id
 * @desc    Delete deal
 */
router.delete('/:id', asyncHandler(async (req, res) => {
  const { error } = await supabase
    .from('deals')
    .delete()
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId);

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, message: 'Deal deleted' });
}));

export default router;

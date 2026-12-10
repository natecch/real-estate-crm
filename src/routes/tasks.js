/**
 * Tasks routes
 */

import { Router } from 'express';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);

/**
 * @route   GET /api/tasks
 * @desc    Get all tasks
 */
router.get('/', asyncHandler(async (req, res) => {
  const { status, type, priority, upcoming, page = 1, limit = 50 } = req.query;
  
  let query = supabase
    .from('tasks')
    .select(`
      *,
      contacts (id, name),
      deals (id, title, property_id)
    `, { count: 'exact' })
    .eq('user_id', req.user.userId)
    .order('due_date', { ascending: true })
    .order('due_time', { ascending: true });

  if (status) query = query.eq('status', status);
  if (type) query = query.eq('type', type);
  if (priority) query = query.eq('priority', priority);
  
  if (upcoming === 'true') {
    const today = new Date().toISOString().split('T')[0];
    query = query.gte('due_date', today).eq('status', 'pending');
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
 * @route   GET /api/tasks/today
 * @desc    Get today's tasks
 */
router.get('/today', asyncHandler(async (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  
  const { data, error } = await supabase
    .from('tasks')
    .select(`
      *,
      contacts (id, name),
      deals (id, title)
    `)
    .eq('user_id', req.user.userId)
    .eq('due_date', today)
    .eq('status', 'pending')
    .order('due_time', { ascending: true });

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   GET /api/tasks/:id
 * @desc    Get single task
 */
router.get('/:id', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('tasks')
    .select(`
      *,
      contacts (id, name, email, phone),
      deals (id, title, value, stage)
    `)
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .single();

  if (error || !data) {
    return res.status(404).json({
      success: false,
      error: { message: 'Task not found' }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   POST /api/tasks
 * @desc    Create task
 */
router.post('/', asyncHandler(async (req, res) => {
  const { title, description, type, priority, dueDate, dueTime, dealId, contactId } = req.body;

  if (!title) {
    return res.status(400).json({
      success: false,
      error: { message: 'Title is required' }
    });
  }

  const { data, error } = await supabase
    .from('tasks')
    .insert({
      user_id: req.user.userId,
      title,
      description,
      type: type || 'task',
      priority: priority || 'medium',
      due_date: dueDate,
      due_time: dueTime,
      deal_id: dealId,
      contact_id: contactId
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
 * @route   PUT /api/tasks/:id
 * @desc    Update task
 */
router.put('/:id', asyncHandler(async (req, res) => {
  const updates = req.body;
  
  const dbUpdates = {};
  if (updates.title) dbUpdates.title = updates.title;
  if (updates.description !== undefined) dbUpdates.description = updates.description;
  if (updates.type) dbUpdates.type = updates.type;
  if (updates.priority) dbUpdates.priority = updates.priority;
  if (updates.status) dbUpdates.status = updates.status;
  if (updates.dueDate) dbUpdates.due_date = updates.dueDate;
  if (updates.dueTime !== undefined) dbUpdates.due_time = updates.dueTime;
  
  if (updates.status === 'completed') {
    dbUpdates.completed_at = new Date().toISOString();
  }

  const { data, error } = await supabase
    .from('tasks')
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
      error: { message: 'Task not found' }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   POST /api/tasks/:id/complete
 * @desc    Mark task as complete
 */
router.post('/:id/complete', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('tasks')
    .update({
      status: 'completed',
      completed_at: new Date().toISOString()
    })
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .select()
    .single();

  if (error || !data) {
    return res.status(404).json({
      success: false,
      error: { message: 'Task not found' }
    });
  }

  res.json({ success: true, data, message: 'Task completed' });
}));

/**
 * @route   DELETE /api/tasks/:id
 * @desc    Delete task
 */
router.delete('/:id', asyncHandler(async (req, res) => {
  const { error } = await supabase
    .from('tasks')
    .delete()
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId);

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, message: 'Task deleted' });
}));

export default router;

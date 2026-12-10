/**
 * Dashboard routes - Statistics and analytics
 */

import { Router } from 'express';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);

/**
 * @route   GET /api/dashboard/stats
 * @desc    Get dashboard statistics
 */
router.get('/stats', asyncHandler(async (req, res) => {
  const userId = req.user.userId;

  // Get counts in parallel
  const [
    leadsResult,
    dealsResult,
    propertiesResult,
    tasksResult,
    wonDealsResult
  ] = await Promise.all([
    // Total leads (excluding converted)
    supabase
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .neq('status', 'converted'),

    // Active deals
    supabase
      .from('deals')
      .select('value', { count: 'exact' })
      .eq('user_id', userId)
      .neq('stage', 'won')
      .neq('stage', 'lost'),

    // Available properties
    supabase
      .from('properties')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'available'),

    // Pending tasks
    supabase
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'pending'),

    // Won deals for commission calculation
    supabase
      .from('deals')
      .select('value, commission_rate')
      .eq('user_id', userId)
      .eq('stage', 'won')
  ]);

  // Calculate pipeline value
  const pipelineValue = dealsResult.data?.reduce((sum, d) => sum + (d.value || 0), 0) || 0;

  // Calculate total commission
  const commissionEarned = wonDealsResult.data?.reduce(
    (sum, d) => sum + ((d.value || 0) * (d.commission_rate || 2.5) / 100),
    0
  ) || 0;

  res.json({
    success: true,
    data: {
      openLeads: leadsResult.count || 0,
      activeDeals: dealsResult.count || 0,
      pipelineValue,
      availableProperties: propertiesResult.count || 0,
      pendingTasks: tasksResult.count || 0,
      dealsClosed: wonDealsResult.data?.length || 0,
      commissionEarned
    }
  });
}));

/**
 * @route   GET /api/dashboard/pipeline-summary
 * @desc    Get pipeline summary by stage
 */
router.get('/pipeline-summary', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('deals')
    .select('stage, value, probability')
    .eq('user_id', req.user.userId);

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  const stages = {
    new: { count: 0, value: 0, weighted: 0 },
    qualified: { count: 0, value: 0, weighted: 0 },
    viewing: { count: 0, value: 0, weighted: 0 },
    negotiation: { count: 0, value: 0, weighted: 0 },
    won: { count: 0, value: 0, weighted: 0 },
    lost: { count: 0, value: 0, weighted: 0 }
  };

  data.forEach(deal => {
    if (stages[deal.stage]) {
      stages[deal.stage].count++;
      stages[deal.stage].value += deal.value || 0;
      stages[deal.stage].weighted += (deal.value || 0) * (deal.probability || 0) / 100;
    }
  });

  res.json({ success: true, data: stages });
}));

/**
 * @route   GET /api/dashboard/lead-sources
 * @desc    Get leads grouped by source
 */
router.get('/lead-sources', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('leads')
    .select('source')
    .eq('user_id', req.user.userId);

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  const sources = {};
  data.forEach(lead => {
    const source = lead.source || 'Unknown';
    sources[source] = (sources[source] || 0) + 1;
  });

  const result = Object.entries(sources).map(([source, count]) => ({
    source,
    count,
    percentage: Math.round((count / data.length) * 100)
  })).sort((a, b) => b.count - a.count);

  res.json({ success: true, data: result });
}));

/**
 * @route   GET /api/dashboard/recent-activity
 * @desc    Get recent activities
 */
router.get('/recent-activity', asyncHandler(async (req, res) => {
  const { limit = 20 } = req.query;

  const { data, error } = await supabase
    .from('activities')
    .select('*')
    .eq('user_id', req.user.userId)
    .order('created_at', { ascending: false })
    .limit(parseInt(limit));

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   GET /api/dashboard/upcoming-tasks
 * @desc    Get upcoming tasks for dashboard
 */
router.get('/upcoming-tasks', asyncHandler(async (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const { data, error } = await supabase
    .from('tasks')
    .select(`
      *,
      contacts (name),
      deals (title)
    `)
    .eq('user_id', req.user.userId)
    .eq('status', 'pending')
    .gte('due_date', today)
    .lte('due_date', nextWeek)
    .order('due_date', { ascending: true })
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
 * @route   GET /api/dashboard/monthly-performance
 * @desc    Get monthly performance metrics
 */
router.get('/monthly-performance', asyncHandler(async (req, res) => {
  const { months = 6 } = req.query;
  
  // Get won deals from last N months
  const startDate = new Date();
  startDate.setMonth(startDate.getMonth() - parseInt(months));
  startDate.setDate(1);

  const { data, error } = await supabase
    .from('deals')
    .select('value, commission_rate, closed_at')
    .eq('user_id', req.user.userId)
    .eq('stage', 'won')
    .gte('closed_at', startDate.toISOString());

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  // Group by month
  const monthlyData = {};
  data.forEach(deal => {
    const month = new Date(deal.closed_at).toISOString().slice(0, 7); // YYYY-MM
    if (!monthlyData[month]) {
      monthlyData[month] = { deals: 0, value: 0, commission: 0 };
    }
    monthlyData[month].deals++;
    monthlyData[month].value += deal.value || 0;
    monthlyData[month].commission += (deal.value || 0) * (deal.commission_rate || 2.5) / 100;
  });

  const result = Object.entries(monthlyData)
    .map(([month, stats]) => ({
      month,
      ...stats,
      value: Math.round(stats.value),
      commission: Math.round(stats.commission)
    }))
    .sort((a, b) => a.month.localeCompare(b.month));

  res.json({ success: true, data: result });
}));

export default router;

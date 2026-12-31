/**
 * Settings routes
 */

import { Router } from 'express';
import { createClient } from '@supabase/supabase-js';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { timedFetch } from '../services/timedFetch.js';
import { unreachable, tryLater } from './auth.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

// Keys saved by older versions must never go back to the browser
export const safeSettings = (row) => {
  if (!row) return row;
  const { accessToken, appSecret, verifyToken, ...whatsapp_config } = row.whatsapp_config || {};
  return { ...row, whatsapp_config };
};

const router = Router();
router.use(authenticate);

/**
 * @route   GET /api/settings
 * @desc    Get user settings
 */
router.get('/', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('settings')
    .select('*')
    .eq('user_id', req.user.userId)
    .single();

  if (error) {
    // Create settings if not exists
    if (error.code === 'PGRST116') {
      const { data: newSettings, error: createError } = await supabase
        .from('settings')
        .insert({ user_id: req.user.userId })
        .select()
        .single();

      if (createError) {
        return res.status(400).json({
          success: false,
          error: { message: createError.message }
        });
      }

      return res.json({ success: true, data: newSettings });
    }

    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, data: safeSettings(data) });
}));

/**
 * @route   PUT /api/settings/preferences
 * @desc    Update preferences
 */
router.put('/preferences', asyncHandler(async (req, res) => {
  const { currency, dateFormat, commissionRate, language, timezone, theme } = req.body;

  const { data, error } = await supabase
    .from('settings')
    .update({
      preferences: {
        currency,
        dateFormat,
        commissionRate,
        language,
        timezone,
        theme
      }
    })
    .eq('user_id', req.user.userId)
    .select()
    .single();

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, data: data.preferences });
}));

/**
 * @route   PUT /api/settings/notifications
 * @desc    Update notification settings
 */
router.put('/notifications', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('settings')
    .update({ notifications: req.body })
    .eq('user_id', req.user.userId)
    .select()
    .single();

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, data: data.notifications });
}));

/**
 * @route   PUT /api/settings/whatsapp
 * @desc    Update WhatsApp configuration
 */
router.put('/whatsapp', asyncHandler(async (req, res) => {
  const { wabaId, phoneNumberId, accessToken, appSecret, verifyToken, connectedPhone } = req.body;

  // In production, encrypt sensitive fields before storing
  const whatsappConfig = {
    wabaId,
    phoneNumberId,
    // These should be encrypted in production
    accessToken,
    appSecret,
    verifyToken,
    connectedPhone,
    enabled: !!(phoneNumberId && accessToken),
    lastUpdated: new Date().toISOString()
  };

  const { data, error } = await supabase
    .from('settings')
    .update({ whatsapp_config: whatsappConfig })
    .eq('user_id', req.user.userId)
    .select()
    .single();

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  // Don't return sensitive data
  const safeConfig = { ...whatsappConfig };
  delete safeConfig.accessToken;
  delete safeConfig.appSecret;

  res.json({ success: true, data: safeConfig });
}));

/**
 * @route   PUT /api/settings/integrations
 * @desc    Update integration settings
 */
router.put('/integrations', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('settings')
    .update({ integrations: req.body })
    .eq('user_id', req.user.userId)
    .select()
    .single();

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, data: data.integrations });
}));

/**
 * @route   PUT /api/settings/profile
 * @desc    Update profile settings
 */
router.put('/profile', asyncHandler(async (req, res) => {
  const { fullName, phone, agency, licenseNumber, avatarUrl } = req.body;

  const { data, error } = await supabase
    .from('profiles')
    .update({
      full_name: fullName,
      phone,
      agency,
      license_number: licenseNumber,
      avatar_url: avatarUrl,
      updated_at: new Date().toISOString()
    })
    .eq('id', req.user.userId)
    .select()
    .single();

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   POST /api/settings/change-password
 * @desc    Change password
 */
router.post('/change-password', asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  if (!newPassword || newPassword.length < 8) {
    return res.status(400).json({
      success: false,
      error: { message: 'Password must be at least 8 characters' }
    });
  }

  // Verify the current password on a throwaway client before changing it
  const checker = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    global: { fetch: timedFetch },
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { error: verifyError } = await checker.auth.signInWithPassword({
    email: req.user.email,
    password: currentPassword || ''
  });
  if (verifyError && unreachable(verifyError)) return tryLater(res);
  if (verifyError) {
    return res.status(400).json({
      success: false,
      error: { message: 'Current password is incorrect' }
    });
  }

  const { error } = await supabase.auth.admin.updateUserById(req.user.userId, {
    password: newPassword
  });

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, message: 'Password changed successfully' });
}));

export default router;

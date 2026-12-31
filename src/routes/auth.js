/**
 * Authentication routes
 */

import { Router } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../services/supabase.js';
import { timedFetch } from '../services/timedFetch.js';

// Throwaway client per login so no session is kept in memory
const authClient = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
  global: { fetch: timedFetch },
  auth: { autoRefreshToken: false, persistSession: false }
});
import { asyncHandler } from '../middleware/errorHandler.js';

const router = Router();

// The sign-in service didn't answer, which says nothing about the password
export const unreachable = (error) => !error.status || error.status >= 500;
export const tryLater = (res) => res.status(503).json({
  success: false,
  error: { message: 'The sign-in service is not answering. Please try again in a moment.' }
});

/**
 * @route   POST /api/auth/register
 * @desc    Register new user
 */
router.post('/register', asyncHandler(async (req, res) => {
  // Public signup is closed unless explicitly enabled; admins add users instead
  if (process.env.ALLOW_REGISTRATION !== 'true') {
    return res.status(403).json({
      success: false,
      error: { message: 'Public registration is closed. Ask an administrator to create your account.' }
    });
  }

  const { email, password, fullName, phone, agency, licenseNumber } = req.body;

  // Validate input
  if (!email || !password) {
    return res.status(400).json({
      success: false,
      error: { message: 'Email and password are required' }
    });
  }

  // Create user in Supabase Auth
  const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName }
  });

  if (authError) {
    return res.status(400).json({
      success: false,
      error: { message: authError.message }
    });
  }

  // Create profile
  const { error: profileError } = await supabaseAdmin
    .from('profiles')
    .upsert({
      id: authData.user.id,
      email,
      full_name: fullName,
      phone,
      agency,
      license_number: licenseNumber,
      role: 'agent'
    });

  if (profileError) {
    console.error('Profile creation error:', profileError);
    // Continue anyway - profile might be created by trigger
  }

  // Create settings
  await supabaseAdmin
    .from('settings')
    .upsert({ user_id: authData.user.id }, { onConflict: 'user_id', ignoreDuplicates: true });

  // Generate JWT
  const token = jwt.sign(
    { 
      userId: authData.user.id, 
      email, 
      role: 'agent' 
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );

  res.status(201).json({
    success: true,
    data: {
      user: {
        id: authData.user.id,
        email,
        fullName,
        role: 'agent'
      },
      token
    }
  });
}));

/**
 * @route   POST /api/auth/login
 * @desc    Login user
 */
router.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({
      success: false,
      error: { message: 'Email and password are required' }
    });
  }

  // Sign in with Supabase
  const { data, error } = await authClient().auth.signInWithPassword({
    email,
    password
  });

  if (error && unreachable(error)) return tryLater(res);
  if (error) {
    return res.status(401).json({
      success: false,
      error: { message: 'Invalid credentials' }
    });
  }

  // Get profile
  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', data.user.id)
    .maybeSingle();
  if (profileError) return tryLater(res); // without it we can't tell whether the account is disabled

  // Generate JWT
  if (profile && profile.is_active === false) {
    return res.status(403).json({
      success: false,
      error: { message: 'This account has been disabled. Contact an administrator.' }
    });
  }

  const token = jwt.sign(
    { 
      userId: data.user.id, 
      email: data.user.email,
      role: profile?.role || 'agent'
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );

  res.json({
    success: true,
    data: {
      user: {
        id: data.user.id,
        email: data.user.email,
        fullName: profile?.full_name,
        phone: profile?.phone,
        role: profile?.role || 'agent',
        agency: profile?.agency
      },
      token
    }
  });
}));

/**
 * @route   POST /api/auth/logout
 * @desc    Logout user
 */
router.post('/logout', asyncHandler(async (req, res) => {
  const { error } = await Promise.resolve({ error: null });
  
  res.json({
    success: true,
    message: 'Logged out successfully'
  });
}));

/**
 * @route   GET /api/auth/me
 * @desc    Get current user
 */
router.get('/me', asyncHandler(async (req, res) => {
  const authHeader = req.headers.authorization;
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      error: { message: 'No token provided' }
    });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    const { data: profile, error } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', decoded.userId)
      .single();

    if (error || !profile) {
      return res.status(404).json({
        success: false,
        error: { message: 'User not found' }
      });
    }

    res.json({
      success: true,
      data: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        phone: profile.phone,
        role: profile.role,
        agency: profile.agency,
        licenseNumber: profile.license_number,
        avatarUrl: profile.avatar_url
      }
    });
  } catch (error) {
    return res.status(401).json({
      success: false,
      error: { message: 'Invalid token' }
    });
  }
}));

/**
 * @route   POST /api/auth/forgot-password
 * @desc    Request password reset
 */
router.post('/forgot-password', asyncHandler(async (req, res) => {
  const { email } = req.body;

  const { error } = await authClient().auth.resetPasswordForEmail(email, {
    redirectTo: `${process.env.FRONTEND_URL}/reset-password`
  });

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({
    success: true,
    message: 'Password reset email sent'
  });
}));

/**
 * @route   POST /api/auth/reset-password
 * @desc    Reset password with token
 */
router.post('/reset-password', (req, res) => {
  res.status(501).json({
    success: false,
    error: { message: 'Password reset is not supported yet' }
  });
});

export default router;

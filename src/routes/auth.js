/**
 * Authentication routes
 */

import { Router } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { supabase, supabaseAdmin } from '../services/supabase.js';
import { asyncHandler } from '../middleware/errorHandler.js';

const router = Router();

/**
 * @route   POST /api/auth/register
 * @desc    Register new user
 */
router.post('/register', asyncHandler(async (req, res) => {
  const { email, password, fullName, phone, agency, licenseNumber } = req.body;

  // Validate input
  if (!email || !password) {
    return res.status(400).json({
      success: false,
      error: { message: 'Email and password are required' }
    });
  }

  // Create user in Supabase Auth
  const { data: authData, error: authError } = await supabaseAdmin.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name: fullName
      }
    }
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
    .insert({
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
    .insert({ user_id: authData.user.id });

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
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password
  });

  if (error) {
    return res.status(401).json({
      success: false,
      error: { message: 'Invalid credentials' }
    });
  }

  // Get profile
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', data.user.id)
    .single();

  // Generate JWT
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
  const { error } = await supabase.auth.signOut();
  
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

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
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
router.post('/reset-password', asyncHandler(async (req, res) => {
  const { token, password } = req.body;

  const { error } = await supabase.auth.updateUser({
    password
  });

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({
    success: true,
    message: 'Password updated successfully'
  });
}));

export default router;

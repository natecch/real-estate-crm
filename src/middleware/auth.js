/**
 * Authentication middleware
 */

import jwt from 'jsonwebtoken';
import { supabaseAdmin } from '../services/supabase.js';

// Live role / active status lookup (short cache) so role changes and
// deactivation take effect without waiting for the JWT to expire.
const profileCache = new Map();
const PROFILE_TTL_MS = 30 * 1000;

export const invalidateProfileCache = (userId) => {
  if (userId) profileCache.delete(userId);
  else profileCache.clear();
};

async function lookupProfile(userId) {
  const hit = profileCache.get(userId);
  if (hit && Date.now() - hit.at < PROFILE_TTL_MS) return hit;

  let { data, error } = await supabaseAdmin
    .from('profiles')
    .select('role, is_active')
    .eq('id', userId)
    .maybeSingle();

  if (error && /is_active/.test(error.message || '')) {
    // Column not migrated yet: fall back to role only
    ({ data, error } = await supabaseAdmin.from('profiles').select('role').eq('id', userId).maybeSingle());
  }
  if (error) throw error;

  const value = {
    role: data?.role || 'agent',
    active: data ? data.is_active !== false : false,
    at: Date.now()
  };
  profileCache.set(userId, value);
  return value;
}

export const authenticate = async (req, res, next) => {
  try {
    // Get token from header
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: { message: 'Access denied. No token provided.' }
      });
    }

    const token = authHeader.split(' ')[1];

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const profile = await lookupProfile(decoded.userId);
    if (!profile.active) {
      return res.status(403).json({
        success: false,
        error: { message: 'Account disabled', code: 'ACCOUNT_DISABLED' }
      });
    }

    // Add user to request (role comes from the database, not the token)
    req.user = { ...decoded, role: profile.role };
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: { message: 'Token expired', code: 'TOKEN_EXPIRED' }
      });
    }

    if (error.name === 'JsonWebTokenError' || error.name === 'NotBeforeError') {
      return res.status(401).json({
        success: false,
        error: { message: 'Invalid token' }
      });
    }

    console.error('Auth error:', error);
    return res.status(500).json({
      success: false,
      error: { message: 'Authentication check failed' }
    });
  }
};

// Optional: Role-based authorization
export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: { message: 'Not authenticated' }
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: { message: 'Not authorized for this action' }
      });
    }

    next();
  };
};

// Optional authentication (doesn't fail if no token)
export const optionalAuth = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      req.user = decoded;
    }
    
    next();
  } catch (error) {
    // Continue without user
    next();
  }
};

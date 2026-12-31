/**
 * Supabase client configuration
 */

import { createClient } from '@supabase/supabase-js';
import { timedFetch } from './timedFetch.js';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('❌ Missing Supabase configuration. Check your .env file.');
}

// Regular client (respects RLS)
export const supabase = createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: timedFetch } });

// Admin client (bypasses RLS - use carefully)
export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  global: { fetch: timedFetch },
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
});

// Helper to get user from JWT
export const getUser = async (token) => {
  try {
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error) throw error;
    return user;
  } catch (error) {
    console.error('Error getting user:', error);
    return null;
  }
};

// Helper to set auth context for RLS
export const setAuthContext = async (token) => {
  const { data, error } = await supabase.auth.setSession({
    access_token: token,
    refresh_token: token // Simplified - in production, handle refresh properly
  });
  
  if (error) {
    console.error('Error setting auth context:', error);
  }
  
  return data;
};

export default supabase;

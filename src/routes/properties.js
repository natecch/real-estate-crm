/**
 * Properties routes
 */

import { Router } from 'express';
import { supabaseAdmin as supabase } from '../services/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);

/**
 * @route   GET /api/properties
 * @desc    Get all properties
 */
router.get('/', asyncHandler(async (req, res) => {
  const { type, status, area, priceType, minPrice, maxPrice, search, page = 1, limit = 50 } = req.query;
  
  let query = supabase
    .from('properties')
    .select('*', { count: 'exact' })
    .eq('user_id', req.user.userId)
    .order('created_at', { ascending: false });

  if (type) query = query.eq('type', type);
  if (status) query = query.eq('status', status);
  if (area) query = query.ilike('area', `%${area}%`);
  if (priceType) query = query.eq('price_type', priceType);
  if (minPrice) query = query.gte('price', minPrice);
  if (maxPrice) query = query.lte('price', maxPrice);
  if (search) {
    query = query.or(`title.ilike.%${search}%,area.ilike.%${search}%,address.ilike.%${search}%`);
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
 * @route   GET /api/properties/:id
 * @desc    Get single property
 */
router.get('/:id', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('properties')
    .select(`
      *,
      deals (*)
    `)
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .single();

  if (error || !data) {
    return res.status(404).json({
      success: false,
      error: { message: 'Property not found' }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   POST /api/properties
 * @desc    Create property
 */
router.post('/', asyncHandler(async (req, res) => {
  const {
    title, type, area, address, sizeSqft, bedrooms, bathrooms,
    price, priceType, status, ownerName, ownerPhone, ownerEmail,
    description, images, features
  } = req.body;

  if (!title || !type) {
    return res.status(400).json({
      success: false,
      error: { message: 'Title and type are required' }
    });
  }

  const { data, error } = await supabase
    .from('properties')
    .insert({
      user_id: req.user.userId,
      title,
      type,
      area,
      address,
      size_sqft: sizeSqft,
      bedrooms,
      bathrooms,
      price,
      price_type: priceType || 'sale',
      status: status || 'available',
      owner_name: ownerName,
      owner_phone: ownerPhone,
      owner_email: ownerEmail,
      description,
      images: images || [],
      features: features || []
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
  await supabase.from('activities').insert({
    user_id: req.user.userId,
    type: 'property_created',
    title: 'New property listed',
    description: `Property "${title}" added in ${area || 'Unknown area'}`,
    metadata: { property_id: data.id }
  });

  res.status(201).json({ success: true, data });
}));

/**
 * @route   PUT /api/properties/:id
 * @desc    Update property
 */
router.put('/:id', asyncHandler(async (req, res) => {
  const updates = req.body;
  
  // Convert camelCase to snake_case
  const dbUpdates = {};
  const fieldMap = {
    sizeSqft: 'size_sqft',
    priceType: 'price_type',
    ownerName: 'owner_name',
    ownerPhone: 'owner_phone',
    ownerEmail: 'owner_email'
  };
  
  Object.keys(updates).forEach(key => {
    const dbKey = fieldMap[key] || key;
    dbUpdates[dbKey] = updates[key];
  });

  const { data, error } = await supabase
    .from('properties')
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
      error: { message: 'Property not found' }
    });
  }

  res.json({ success: true, data });
}));

/**
 * @route   DELETE /api/properties/:id
 * @desc    Delete property
 */
router.delete('/:id', asyncHandler(async (req, res) => {
  const { error } = await supabase
    .from('properties')
    .delete()
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId);

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, message: 'Property deleted' });
}));

export default router;

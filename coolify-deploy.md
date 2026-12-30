# Coolify Deployment Guide

## Prerequisites

1. A Coolify instance running (self-hosted or Coolify Cloud)
2. A Supabase project (free tier at supabase.com)
3. A Meta WhatsApp Business app (optional, for WhatsApp features)
4. A Git repository with your code

## Step 1: Prepare Supabase

### 1.1 Create Supabase Project

1. Go to [supabase.com](https://supabase.com) and sign in
2. Click "New Project"
3. Name it `real-estate-crm`
4. Set a strong database password (save this!)
5. Choose a region close to you
6. Click "Create new project"

### 1.2 Run Database Schema

1. Wait for project to be ready (~2 minutes)
2. Go to **SQL Editor** in the left sidebar
3. Click "New Query"
4. Copy the contents of `src/database/schema.sql` and paste it (once it has run, do the same with `src/database/002_link_people.sql`)
5. Click "Run" (or press Ctrl+Enter)
6. You should see "Success. No rows returned" - that's good!

### 1.3 Get API Keys

1. Go to **Project Settings** (gear icon) → **API**
2. Copy these values:
   - **Project URL** → This is your `SUPABASE_URL`
   - **anon public** key → This is your `SUPABASE_ANON_KEY`
   - **service_role** key → This is your `SUPABASE_SERVICE_ROLE_KEY` (click "Reveal" to see it)

## Step 2: Prepare Git Repository

### Option A: Push to GitHub

```bash
cd c:\Claude\crm-backend
git init
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/YOUR_USERNAME/real-estate-crm.git
git push -u origin main
```

### Option B: Use Coolify's Git Integration

Coolify can also deploy from:
- GitLab
- Bitbucket
- Gitea
- Or use a Docker image

## Step 3: Deploy on Coolify

### 3.1 Create New Resource

1. Open your Coolify dashboard
2. Go to your project (or create one)
3. Click **New Resource** → **Docker Compose**

### 3.2 Connect Repository

1. Choose your Git provider
2. Select your repository
3. Choose the branch (usually `main`)

### 3.3 Configure Environment Variables

Click on **Environment Variables** and add:

```env
# Supabase (required)
SUPABASE_URL=https://your-project-id.supabase.co
SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

# JWT (required)
JWT_SECRET=your-super-secret-jwt-key-change-this

# Server
PORT=3001
NODE_ENV=production
FRONTEND_URL=https://your-frontend-domain.com

# WhatsApp (optional - leave empty if not using)
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_WABA_ID=
WHATSAPP_APP_SECRET=
WHATSAPP_VERIFY_TOKEN=

# Encryption (required)
ENCRYPTION_KEY=generate-a-64-character-hex-key-here
```

### 3.4 Generate Required Keys

**JWT Secret:**
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Encryption Key:**
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3.5 Deploy

1. Click **Deploy**
2. Wait for the build to complete
3. Check the logs for any errors

## Step 4: Configure Domain

1. In Coolify, go to your resource → **Domains**
2. Add your domain (e.g., `api.yourdomain.com`)
3. Enable **HTTPS** (Coolify uses Let's Encrypt)
4. Update your frontend's `API_BASE_URL` to point to this domain

## Step 5: Deploy Frontend (Optional)

The frontend is static HTML/CSS/JS. You can:

### Option A: Serve from same backend

Add to `src/index.js`:

```javascript
import express from 'express';
import path from 'path';

// ... existing code ...

// Serve static files from crm directory
app.use(express.static(path.join(process.cwd(), '../crm')));

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(process.cwd(), '../crm/index.html'));
});
```

### Option B: Deploy to CDN/Vercel/Netlify

1. Build the frontend
2. Deploy to any static hosting
3. Update CORS in backend to allow the frontend domain

### Option C: Coolify Static Site

1. Create a new **Static Site** resource in Coolify
2. Point to the `crm/` directory
3. Configure domain

## Step 6: Configure WhatsApp Webhook (Optional)

If using WhatsApp:

1. In Meta Business Suite, go to WhatsApp → Configuration
2. Set webhook URL: `https://your-api-domain.com/api/whatsapp/webhook`
3. Set verify token (same as `WHATSAPP_VERIFY_TOKEN`)
4. Subscribe to events:
   - `messages`
   - `message_template_status_update`

## Troubleshooting

### Container won't start

```bash
# Check logs in Coolify dashboard
# Common issues:
# - Missing environment variables
# - Port conflict
# - Database connection failed
```

### Database connection fails

```bash
# Verify Supabase credentials
# Check if IP is allowed (Supabase allows all by default)
# Test connection:
curl https://your-project.supabase.co/rest/v1/ \
  -H "apikey: YOUR_ANON_KEY"
```

### CORS errors

```bash
# Update FRONTEND_URL in environment variables
# Restart the container
```

### Health check

```bash
curl https://your-api-domain.com/health
# Should return: {"status":"healthy","timestamp":"..."}
```

## Environment Variables Reference

| Variable | Required | Description |
|----------|----------|-------------|
| `SUPABASE_URL` | ✅ | Supabase project URL |
| `SUPABASE_ANON_KEY` | ✅ | Public API key |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | Admin API key (bypasses RLS) |
| `JWT_SECRET` | ✅ | Secret for JWT signing |
| `ENCRYPTION_KEY` | ✅ | 64-char hex for token encryption |
| `PORT` | No | Default: 3001 |
| `NODE_ENV` | No | Default: production |
| `FRONTEND_URL` | No | For CORS configuration |
| `WHATSAPP_*` | No | WhatsApp API credentials |

## Next Steps

1. Create your first user account via the API
2. Test authentication
3. Configure WhatsApp if needed
4. Set up backups for Supabase

## Support

- Coolify Docs: https://coolify.io/docs
- Supabase Docs: https://supabase.com/docs
- Meta WhatsApp Docs: https://developers.facebook.com/docs/whatsapp

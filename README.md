# Real Estate CRM - Full Stack

A fully functional Real Estate CRM with WhatsApp Business API integration.

## Tech Stack

- **Frontend**: HTML, CSS, JavaScript (Vanilla)
- **Backend**: Node.js, Express.js
- **Database**: Supabase (PostgreSQL with RLS)
- **WhatsApp**: Meta Cloud API (Official Business API)
- **Deploy**: Coolify / Docker

## Quick Start

### 1. Set up Supabase

1. Create a free account at [supabase.com](https://supabase.com)
2. Create a new project
3. Go to SQL Editor and run the contents of `src/database/schema.sql`, then `src/database/002_link_people.sql`
4. Get your API keys from Project Settings → API

### 2. Set up WhatsApp Business API

1. Go to [Meta for Developers](https://developers.facebook.com)
2. Create a Business app
3. Add WhatsApp product
4. Get your:
   - Phone Number ID
   - WhatsApp Business Account ID (WABA ID)
   - Access Token (create a System User)
   - App Secret

### 3. Configure Environment

```bash
cd crm-backend
cp .env.example .env
```

Edit `.env` with your values:

```env
# Supabase
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# JWT
JWT_SECRET=your-random-secret

# WhatsApp
WHATSAPP_PHONE_NUMBER_ID=your-phone-id
WHATSAPP_ACCESS_TOKEN=your-token
WHATSAPP_WABA_ID=your-waba-id
WHATSAPP_APP_SECRET=your-app-secret
WHATSAPP_VERIFY_TOKEN=your-custom-token

# Encryption
ENCRYPTION_KEY=your-64-char-hex-key
```

Generate encryption key:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 4. Install & Run

```bash
npm install
npm run dev
```

Server will run on `http://localhost:3001`

### 5. Configure Webhook

For local development:
```bash
npx ngrok http 3001
```

Use the ngrok URL in Meta webhook config:
- URL: `https://your-ngrok.ngrok.app/api/whatsapp/webhook`
- Verify Token: Same as `WHATSAPP_VERIFY_TOKEN`

Subscribe to events:
- `messages`
- `message_template_status_update`
- `message_template_quality_update`

## Deploy to Coolify

### Option 1: Docker

1. Push code to Git repository
2. In Coolify, create new resource → Docker
3. Connect your repository
4. Set environment variables
5. Deploy

### Option 2: Docker Compose

```bash
docker-compose up -d
```

## API Endpoints

### Auth
- `POST /api/auth/register` - Register user
- `POST /api/auth/login` - Login
- `POST /api/auth/logout` - Logout
- `GET /api/auth/me` - Get current user

### Dashboard
- `GET /api/dashboard/stats` - Statistics
- `GET /api/dashboard/pipeline-summary` - Pipeline by stage
- `GET /api/dashboard/recent-activity` - Activity feed

### Leads
- `GET /api/leads` - List leads
- `POST /api/leads` - Create lead
- `PUT /api/leads/:id` - Update lead
- `DELETE /api/leads/:id` - Delete lead
- `POST /api/leads/:id/convert` - Convert to contact

### Contacts
- `GET /api/contacts` - List contacts
- `POST /api/contacts` - Create contact
- `PUT /api/contacts/:id` - Update contact
- `DELETE /api/contacts/:id` - Delete contact
- `POST /api/contacts/import` - Import CSV

### Properties
- `GET /api/properties` - List properties
- `POST /api/properties` - Create property
- `PUT /api/properties/:id` - Update property
- `DELETE /api/properties/:id` - Delete property

### Deals
- `GET /api/deals` - List deals
- `GET /api/deals/pipeline` - Kanban view
- `POST /api/deals` - Create deal
- `PUT /api/deals/:id` - Update deal

### Tasks
- `GET /api/tasks` - List tasks
- `GET /api/tasks/today` - Today's tasks
- `POST /api/tasks` - Create task
- `POST /api/tasks/:id/complete` - Mark complete

### WhatsApp
- `GET /api/whatsapp/webhook` - Webhook verification
- `POST /api/whatsapp/webhook` - Receive messages
- `GET /api/whatsapp/conversations` - List conversations
- `GET /api/whatsapp/conversations/:id/messages` - Newest 100 messages
- `POST /api/whatsapp/conversations/:id/read` - Mark as read
- `POST /api/whatsapp/conversations/:id/reply` - Reply (within 24 hours of the client's last message)
- `POST /api/whatsapp/send` - Send text
- `POST /api/whatsapp/send-template` - Send template
- `GET /api/whatsapp/templates` - List templates
- `GET /api/whatsapp/test` - Test connection

### Settings
- `GET /api/settings` - Get settings
- `PUT /api/settings/preferences` - Update preferences

### Admin (admin role only)
- `GET /api/admin/overview` - Totals and users
- `POST /api/admin/users` - Create user
- `PUT /api/admin/users/:id` - Change role, deactivate or reactivate
- `POST /api/admin/users/:id/password` - Set a new password (doesn't end open sessions)
- `POST /api/admin/users/:id/remove` - Move records to `transferTo`, then delete the account
- `GET /api/admin/whatsapp` - Which WhatsApp keys are set (never the secrets)
- `PUT /api/admin/whatsapp` - Save WhatsApp keys, encrypted (needs `003_app_settings.sql`)
- `DELETE /api/admin/whatsapp` - Remove them; the environment variables are used again

## WhatsApp Templates

Create these templates in Meta Business Suite:

### property_viewing_reminder (UTILITY)
```
Hi {{1}}, this is a reminder about your property viewing at {{2}} scheduled for {{3}} at {{4}}. Please confirm your attendance.
```

### new_property_alert (MARKETING)
```
Hi {{1}}, great news! A new property matches your criteria: {{2}} located in {{3}}. Price: {{4}}. Would you like to schedule a viewing?
```

### follow_up (UTILITY)
```
Hi {{1}}, I wanted to follow up on our recent discussion about {{2}}. Do you have any questions or would you like to proceed?
```

## Security

- All sensitive tokens are stored server-side
- Webhook signatures verified with App Secret
- Row Level Security (RLS) on all database tables
- JWT authentication
- CORS protection

## License

MIT

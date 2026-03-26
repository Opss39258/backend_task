// backend/server.js - COMPLETE FIXED VERSION
import express from 'express';
import mysql from 'mysql2/promise';
import { initializeDatabase } from './utils/databaseInitializer.js';
import cors from 'cors';
import path from 'path';
import taskAttachmentsRoutes from './routes/taskAttachments.js';
import { fileURLToPath } from 'url';
import fs from 'fs';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Import all routes
import userRoutes from './routes/users.js';
import authRoutes from './routes/auth.js';
import apiRoutes from './routes/api.js';
import companyRoutes from './routes/company.js';
import simpleExpenseRoutes from './routes/simpleExpenses.js';
import expenseRoutes from './routes/expenses.js';
import documentRoutes from './routes/documents.js';
import invitationRoutes from './routes/invitations.js';
import invitationRegisterRoutes from './routes/invitation-register.js';
import workPanelRoutes from './routes/workPanel.js';
import taskReassignmentRoutes from './routes/taskReassignment.js';
import userActivityRoutes from './routes/userActivity.js';
import simpleActivityRoutes from './routes/simpleActivity.js';
import notesRoutes from './routes/notes.js';
import { taskScheduler } from './services/taskScheduler.js';

// IMPORT STANDALONE PASSWORD RESET ROUTES
import standalonePasswordResetRoutes from './routes/standalone-password-reset.js';

// Initialize express app
const app = express();
const PORT = process.env.PORT || 5001;

// UPLOADS BASE PATH
const UPLOADS_BASE_PATH = '/home/tasktracker/TaskTracker/backend/uploads';
const UPLOADS_BASE_URL = '/uploads';

// Enhanced CORS configuration
app.use(cors({
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Company-Database', 'X-Company-Token', 'X-Company-ID', 'X-Requested-With']
}));

// Add global CORS headers middleware
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Company-Database, X-Company-Token, X-Company-ID, X-Requested-With');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Create upload directories if they don't exist
const createUploadDirectories = () => {
  const directories = [
    UPLOADS_BASE_PATH,
    path.join(UPLOADS_BASE_PATH, 'documents'),
    path.join(UPLOADS_BASE_PATH, 'work-panel'),
    path.join(UPLOADS_BASE_PATH, 'profile-photos'),
    path.join(UPLOADS_BASE_PATH, 'reports'),
    path.join(UPLOADS_BASE_PATH, 'expense-receipts'),
    path.join(UPLOADS_BASE_PATH, 'image-processing'),
    path.join(UPLOADS_BASE_PATH, 'task-attachments'),
    path.join(UPLOADS_BASE_PATH, 'image-processing', 'temp'),
    path.join(UPLOADS_BASE_PATH, 'image-processing', 'processed'),
    path.join(UPLOADS_BASE_PATH, 'image-processing', 'shaped-images')
  ];

  directories.forEach(dir => {
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        console.log(`✅ Created directory: ${dir}`);
      } catch (error) {
        console.error(`❌ Failed to create directory ${dir}:`, error.message);
      }
    }
  });
};

// Create directories on server start
createUploadDirectories();

// Serve static files from uploads directory
app.use('/uploads/documents', express.static(path.join(UPLOADS_BASE_PATH, 'documents')));
app.use('/uploads/work-panel', express.static(path.join(UPLOADS_BASE_PATH, 'work-panel')));
app.use('/uploads/task-attachments', express.static(path.join(UPLOADS_BASE_PATH, 'task-attachments')));
app.use('/uploads/profile-photos', express.static(path.join(UPLOADS_BASE_PATH, 'profile-photos')));
app.use('/uploads/expense-receipts', express.static(path.join(UPLOADS_BASE_PATH, 'expense-receipts')));
app.use('/uploads/image-processing', express.static(path.join(UPLOADS_BASE_PATH, 'image-processing')));
app.use('/uploads/image-processing/shaped-images', express.static(path.join(UPLOADS_BASE_PATH, 'image-processing', 'shaped-images')));
app.use('/reports', express.static(path.join(UPLOADS_BASE_PATH, 'reports')));

// Database initialization with production config
initializeDatabase().then(() => {
  console.log('✅ Database initialization completed on server startup');
}).catch(error => {
  console.error('❌ Database initialization failed on startup:', error.message);
});

// ========== ATTACHMENT DOWNLOAD ROUTES ==========
// These MUST come before the standalone password reset routes

// Download attachment with API prefix (for frontend)
app.get('/api/download/task-attachments/:taskId/:attachmentId', async (req, res) => {
  try {
    const { taskId, attachmentId } = req.params;
    const companyDatabase = req.query.company_db;
    
    console.log('📥 API download request:', {
      taskId,
      attachmentId,
      companyDatabase,
      query: req.query
    });

    if (!companyDatabase) {
      return res.status(400).json({ 
        success: false, 
        error: 'Company database not specified' 
      });
    }

    // Create a direct database connection
    const connection = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '@123',
      database: companyDatabase
    });

    // Get attachment info
    const [attachments] = await connection.execute(
      'SELECT * FROM task_attachments WHERE id = ? AND task_id = ? AND is_deleted = 0',
      [attachmentId, taskId]
    );

    await connection.end();

    if (attachments.length === 0) {
      return res.status(404).json({ 
        success: false, 
        error: 'Attachment not found' 
      });
    }

    const attachment = attachments[0];
    const filePath = path.join(__dirname, 'uploads', 'task-attachments', `task-${taskId}`, attachment.file_name);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ 
        success: false, 
        error: 'File not found on server' 
      });
    }

    // Set headers for download
    res.setHeader('Content-Type', attachment.file_type);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(attachment.original_name)}"`);
    res.setHeader('Content-Length', attachment.file_size);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Company-Database');

    // Stream file
    const fileStream = fs.createReadStream(filePath);
    fileStream.pipe(res);

    fileStream.on('error', (error) => {
      console.error('❌ File stream error:', error);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          error: 'Error streaming file',
          message: error.message
        });
      }
    });

    console.log(`✅ API download: ${attachment.original_name}`);

  } catch (error) {
    console.error('❌ API download error:', error);
    if (!res.headersSent) {
      res.status(500).json({ 
        success: false, 
        error: 'Failed to download file',
        message: error.message 
      });
    }
  }
});

// OPTIONS handler for API download route
app.options('/api/download/task-attachments/:taskId/:attachmentId', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Company-Database');
  res.sendStatus(200);
});

// Direct download route (without API prefix - for backward compatibility)
app.get('/download/task-attachments/:taskId/:attachmentId', async (req, res) => {
  try {
    const { taskId, attachmentId } = req.params;
    const companyDatabase = req.query.company_db;
    
    console.log('📥 Direct download request:', {
      taskId,
      attachmentId,
      companyDatabase
    });

    if (!companyDatabase) {
      return res.status(400).send('Company database not specified. Use company_db query parameter.');
    }

    // Create a direct database connection
    const connection = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '@123',
      database: companyDatabase
    });

    // Get attachment info
    const [attachments] = await connection.execute(
      'SELECT * FROM task_attachments WHERE id = ? AND task_id = ? AND is_deleted = 0',
      [attachmentId, taskId]
    );

    await connection.end();

    if (attachments.length === 0) {
      return res.status(404).send('Attachment not found');
    }

    const attachment = attachments[0];
    const filePath = path.join(__dirname, 'uploads', 'task-attachments', `task-${taskId}`, attachment.file_name);

    if (!fs.existsSync(filePath)) {
      return res.status(404).send('File not found on server');
    }

    // Set headers
    res.setHeader('Content-Type', attachment.file_type);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(attachment.original_name)}"`);
    res.setHeader('Content-Length', attachment.file_size);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Access-Control-Allow-Origin', '*');

    // Stream file
    const fileStream = fs.createReadStream(filePath);
    fileStream.pipe(res);

    console.log(`📥 Direct download: ${attachment.original_name}`);

  } catch (error) {
    console.error('❌ Direct download error:', error);
    res.status(500).send('Failed to download file');
  }
});

// Test download endpoint
app.get('/download/test/:taskId/:attachmentId', async (req, res) => {
  res.json({
    success: true,
    message: 'Test download endpoint works',
    taskId: req.params.taskId,
    attachmentId: req.params.attachmentId,
    query: req.query,
    timestamp: new Date().toISOString()
  });
});

// ========== FRONTEND REDIRECT ROUTES ==========
const frontendUrl = process.env.FRONTEND_URL || 'https://tasktrackerjaydeep.netlify.app';

// Reset password redirect
app.get('/reset-password', (req, res) => {
  const { token, email, company } = req.query;

  if (!token || !email || !company) {
    return res.status(400).send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Invalid Reset Link</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 40px; text-align: center; }
          .error { color: #dc3545; font-size: 24px; margin-bottom: 20px; }
          .info { background: #f8f9fa; padding: 20px; border-radius: 5px; margin: 20px auto; max-width: 600px; }
          .button { display: inline-block; padding: 10px 20px; background: #007bff; color: white; text-decoration: none; border-radius: 5px; margin-top: 20px; }
        </style>
      </head>
      <body>
        <h1 class="error">⚠️ Invalid Password Reset Link</h1>
        <div class="info">
          <p>The password reset link is missing required parameters.</p>
          <p>Please ensure your reset link contains:</p>
          <ul style="text-align: left;">
            <li><strong>Token:</strong> ${token ? '✓ Present' : '✗ Missing'}</li>
            <li><strong>Email:</strong> ${email ? '✓ Present' : '✗ Missing'}</li>
            <li><strong>Company:</strong> ${company ? '✓ Present' : '✗ Missing'}</li>
          </ul>
        </div>
        <p><a href="${frontendUrl}/forgot-password" class="button">Request New Reset Link</a></p>
        <p><a href="${frontendUrl}/login">Back to Login</a></p>
      </body>
      </html>
    `);
  }

  const redirectUrl = `${frontendUrl}/reset-password?token=${token}&email=${email}&company=${company}`;
  console.log(`🔄 Redirecting to frontend reset password: ${redirectUrl}`);
  res.redirect(302, redirectUrl);
});

// Forgot password redirect
app.get('/forgot-password', (req, res) => {
  const redirectUrl = `${frontendUrl}/forgot-password`;
  console.log(`🔄 Redirecting to frontend forgot password: ${redirectUrl}`);
  res.redirect(302, redirectUrl);
});

// Login redirect
app.get('/login', (req, res) => {
  const redirectUrl = `${frontendUrl}/login`;
  console.log(`🔄 Redirecting to frontend login: ${redirectUrl}`);
  res.redirect(302, redirectUrl);
});

// Accept invitation redirect
app.get('/accept-invitation', (req, res) => {
  const { token } = req.query;
  const redirectUrl = token ? `${frontendUrl}/accept-invitation?token=${token}` : `${frontendUrl}/accept-invitation`;
  console.log(`🔄 Redirecting to frontend accept invitation: ${redirectUrl}`);
  res.redirect(302, redirectUrl);
});

// Catch other common frontend routes
const frontendRoutes = [
  '/register',
  '/dashboard',
  '/admin',
  '/admin_d',
  '/user_d',
  '/admin/users',
  '/admin/expenses',
  '/admin/tasks',
  '/user/tasks',
  '/user/mis-form',
  '/user/leave-form'
];

frontendRoutes.forEach(route => {
  app.get(route, (req, res) => {
    const query = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
    const redirectUrl = `${frontendUrl}${route}${query}`;
    console.log(`🔄 Redirecting to frontend ${route}: ${redirectUrl}`);
    res.redirect(302, redirectUrl);
  });
});

// ========== API ROUTES ==========
// NOTE: The standalone password reset routes MUST come first (after attachment routes)
// They are public routes that don't require authentication

// 1. Standalone Password Reset Routes (PUBLIC - NO MIDDLEWARE)
app.use('/api/standalone-password', standalonePasswordResetRoutes);

// 2. Other API Routes (with middleware applied in their own files)
app.use('/api/invitation', invitationRegisterRoutes);
app.use('/api/invitations', invitationRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/company', companyRoutes);
app.use('/api/work-panel', workPanelRoutes);
app.use('/api', apiRoutes);
app.use('/api/simple-expenses', simpleExpenseRoutes);
app.use('/api/notes', notesRoutes);
app.use('/api/users', userRoutes);
app.use('/api/user-activity', userActivityRoutes);
app.use('/api/simple-activity', simpleActivityRoutes);
app.use('/api/task-attachments', taskAttachmentsRoutes);
app.use('/api/reassignment', taskReassignmentRoutes);

// Debug endpoint
app.post('/debug/test-password-reset', async (req, res) => {
  try {
    console.log('🔍 Debug - Request body:', req.body);
    const { email, companyDatabase } = req.body;

    const pool = mysql.createPool({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '123',
      database: companyDatabase,
      connectionLimit: 5,
    });

    const [test] = await pool.execute('SELECT 1 as test');
    console.log('✅ Database connection test successful:', test);

    const [tables] = await pool.execute(
      `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES 
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users'`,
      [companyDatabase]
    );
    console.log('📊 Users table exists:', tables.length > 0);

    const [users] = await pool.execute(
      'SELECT id, name, email FROM users WHERE email = ?',
      [email]
    );
    console.log('👤 User found:', users.length > 0);

    await pool.end();

    res.json({
      success: true,
      database: companyDatabase,
      connection: 'success',
      usersTable: tables.length > 0,
      userExists: users.length > 0,
      user: users[0] || null
    });

  } catch (error) {
    console.error('❌ Debug error:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'OK',
    timestamp: new Date().toISOString(),
    service: 'TaskTracker Backend',
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    port: PORT,
    frontend_url: frontendUrl,
    endpoints: {
      attachment_download: '/api/download/task-attachments/:taskId/:attachmentId',
      password_reset: '/reset-password (redirects to frontend)',
      forgot_password: '/forgot-password (redirects to frontend)',
      login: '/login (redirects to frontend)',
      api_auth: '/api/auth',
      api_company: '/api/company',
      api_standalone_password: '/api/standalone-password'
    }
  });
});

// Storage utility endpoints
app.get('/storage/info', (req, res) => {
  try {
    res.json({
      success: true,
      uploads_base_path: UPLOADS_BASE_PATH,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('❌ Error getting storage info:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get storage info'
    });
  }
});

// Password reset info endpoint
app.get('/password-reset-info', (req, res) => {
  res.json({
    service: 'Password Reset Service',
    status: 'active',
    flow: {
      step1: 'User visits /forgot-password (redirects to frontend)',
      step2: 'Frontend calls POST /api/standalone-password/forgot-password',
      step3: 'Backend sends email with reset link to /reset-password?token=...',
      step4: '/reset-password redirects to frontend reset page',
      step5: 'Frontend calls POST /api/standalone-password/verify-token',
      step6: 'User enters new password, frontend calls POST /api/standalone-password/reset-password'
    },
    frontend_url: frontendUrl,
    timestamp: new Date().toISOString()
  });
});

// Root route
app.get('/', (req, res) => {
  res.json({
    message: 'TaskTracker Backend Server is running!',
    version: '1.0.0',
    port: PORT,
    timestamp: new Date().toISOString(),
    frontend_url: frontendUrl,
    password_reset_flow: {
      forgot_password_page: '/forgot-password (redirects to frontend)',
      reset_password_page: '/reset-password?token=XXX&email=XXX&company=XXX (redirects to frontend)',
      api_endpoint: '/api/standalone-password/forgot-password (POST)'
    },
    endpoints: {
      health: '/health',
      password_reset_info: '/password-reset-info',
      api_auth: '/api/auth',
      api_company: '/api/company'
    }
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('❌ Server Error:', err.stack);
  res.status(500).json({
    error: 'Internal Server Error',
    message: process.env.NODE_ENV === 'development' ? err.message : 'Something went wrong!'
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    error: 'Endpoint not found',
    message: `The requested endpoint ${req.originalUrl} does not exist.`,
    available_endpoints: [
      '/health',
      '/reset-password (with token, email, company parameters)',
      '/forgot-password',
      '/login',
      '/api/download/task-attachments/:taskId/:attachmentId',
      '/api/standalone-password/forgot-password (POST)',
      '/api/auth/login',
      '/api/company/list'
    ]
  });
});

// Start server
app.listen(PORT, '0.0.0.0', () => {
  console.log(`
🚀 Backend server running on http://0.0.0.0:${PORT}
📱 Frontend URL: ${frontendUrl}

📎 Attachment Download Endpoints:
   • API: http://localhost:${PORT}/api/download/task-attachments/:taskId/:attachmentId
   • Direct: http://localhost:${PORT}/download/task-attachments/:taskId/:attachmentId

🔗 Password Reset System:
   • Forgot Password: http://localhost:${PORT}/forgot-password
   • Reset Password: http://localhost:${PORT}/reset-password?token=XXX&email=XXX&company=XXX
   • API Endpoint: POST http://localhost:${PORT}/api/standalone-password/forgot-password
   • API Test: GET http://localhost:${PORT}/api/standalone-password/health

✅ Server started successfully!
  `);

  // Start the task scheduler
  if (taskScheduler) {
    taskScheduler.start();
  }
});

// Graceful shutdown handlers
process.on('SIGINT', async () => {
  console.log('🛑 Shutting down server gracefully...');

  if (taskScheduler) {
    taskScheduler.stop();
    console.log('✅ Task scheduler stopped');
  }

  // Clean up database connections
  try {
    await mysql.createPool({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '@123',
      database: process.env.DB_NAME || 'kgrs02_task_db'
    }).end();
    console.log('✅ Database connections closed');
  } catch (error) {
    console.error('❌ Error closing database connections:', error);
  }

  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('🛑 Shutting down server gracefully...');
  if (taskScheduler) {
    taskScheduler.stop();
    console.log('✅ Task scheduler stopped');
  }
  process.exit(0);
});

export default app;
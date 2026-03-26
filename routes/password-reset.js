// back/routes/standalone-password-reset.js
import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

const router = express.Router();

// Helper function to create database connection
const createPool = (databaseName) => {
  const mysql = require('mysql2/promise');
  return mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '123',
    database: databaseName,
    connectionLimit: 5,
    waitForConnections: true,
    queueLimit: 0
  });
};

// Forgot password endpoint - NO MIDDLEWARE
router.post('/forgot-password', async (req, res) => {
  console.log('🎯 STANDALONE Forgot password endpoint called');
  console.log('📦 Full request:', {
    body: req.body,
    headers: req.headers,
    method: req.method,
    url: req.url
  });
  
  // Parse the request body
  let { email, companyDatabase } = req.body;
  
  // Debug: Log exactly what we received
  console.log('🔍 Raw body received:', JSON.stringify(req.body));
  console.log('🔍 Parsed email:', email);
  console.log('🔍 Parsed companyDatabase:', companyDatabase);
  
  // Validate required fields
  if (!email || !companyDatabase) {
    return res.status(400).json({
      success: false,
      error: 'Email and company database are required',
      received: {
        email: email || 'NOT PROVIDED',
        companyDatabase: companyDatabase || 'NOT PROVIDED',
        bodyKeys: Object.keys(req.body)
      }
    });
  }
  
  // Trim and validate email
  email = email.trim();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({
      success: false,
      error: 'Invalid email format'
    });
  }
  
  // Trim company database
  companyDatabase = companyDatabase.trim();
  
  console.log(`🚀 Processing request for: ${email} in database: ${companyDatabase}`);
  
  let pool;
  try {
    // Create database connection
    console.log(`🔌 Connecting to database: ${companyDatabase}`);
    pool = createPool(companyDatabase);
    
    // Test connection
    const [testResult] = await pool.execute('SELECT 1 as connected');
    console.log('✅ Database connection successful');
    
    // Check if user exists
    console.log(`🔍 Searching for user: ${email}`);
    const [users] = await pool.execute(
      'SELECT id, name, email, status FROM users WHERE email = ?',
      [email]
    );
    
    console.log(`📊 Found ${users.length} user(s)`);
    
    if (users.length === 0) {
      // For security, don't reveal if user doesn't exist
      await pool.end();
      console.log('⚠️ User not found (or inactive)');
      return res.json({
        success: true,
        message: 'If a user exists with this email, a password reset link will be sent.'
      });
    }
    
    const user = users[0];
    console.log(`✅ User found: ${user.name} (${user.email})`);
    
    // Check if user is active
    if (user.status !== 'active') {
      await pool.end();
      return res.status(400).json({
        success: false,
        error: 'Account is inactive. Please contact your administrator.'
      });
    }
    
    // Generate reset token
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = crypto
      .createHash('sha256')
      .update(resetToken)
      .digest('hex');
    
    // Set expiration (1 hour from now)
    const resetTokenExpires = new Date(Date.now() + 60 * 60 * 1000);
    
    console.log('🔐 Generated reset token');
    console.log(`⏰ Token expires: ${resetTokenExpires.toLocaleString()}`);
    
    // Store token in database
    await pool.execute(
      `UPDATE users 
       SET reset_password_token = ?, 
           reset_password_expires = ?, 
           updatedAt = NOW()
       WHERE id = ?`,
      [resetTokenHash, resetTokenExpires, user.id]
    );
    
    await pool.end();
    console.log('✅ Token stored in database');
    
    // Create reset URL
    const resetUrl = `https://tasktrackerjaydeep.netlify.app/reset-password?token=${resetToken}&email=${encodeURIComponent(user.email)}&company=${encodeURIComponent(companyDatabase)}`;
    
    console.log('\n📧 ====== PASSWORD RESET LINK ======');
    console.log(`To: ${user.name} <${user.email}>`);
    console.log(`Database: ${companyDatabase}`);
    console.log(`Reset Link: ${resetUrl}`);
    console.log('=====================================\n');
    
    // Try to send email
    try {
      const { sendPasswordResetEmail } = await import('../utils/emailService.js');
      const companyName = companyDatabase.replace('_task_db', '').toUpperCase();
      await sendPasswordResetEmail(user.email, resetUrl, user.name, companyName);
      console.log(`✅ Email sent to: ${user.email}`);
    } catch (emailError) {
      console.log('⚠️ Email service not available, using console fallback');
    }
    
    res.json({
      success: true,
      message: 'Password reset link has been generated successfully!',
      note: 'Check the server console for the reset link (development mode)',
      email: user.email,
      name: user.name,
      expiresAt: resetTokenExpires.toISOString()
    });
    
  } catch (error) {
    console.error('❌ Error:', error);
    
    if (pool) {
      try {
        await pool.end();
      } catch (e) {
        console.error('Error closing pool:', e);
      }
    }
    
    let errorMessage = 'Failed to process password reset request';
    
    if (error.code === 'ER_BAD_DB_ERROR') {
      errorMessage = `Database '${companyDatabase}' not found. Please check the company database name.`;
    } else if (error.code === 'ER_ACCESS_DENIED_ERROR') {
      errorMessage = 'Database access denied. Please check database credentials.';
    } else if (error.sqlMessage) {
      errorMessage = `Database error: ${error.sqlMessage}`;
    }
    
    res.status(500).json({
      success: false,
      error: errorMessage,
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Verify reset token
router.post('/verify-token', async (req, res) => {
  console.log('🎯 STANDALONE Verify token endpoint called');
  
  const { token, email, company } = req.body;
  
  if (!token || !email || !company) {
    return res.status(400).json({
      success: false,
      error: 'Token, email, and company are required'
    });
  }
  
  let pool;
  try {
    pool = createPool(company);
    
    // Hash the token for comparison
    const resetTokenHash = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');
    
    // Find user with valid token
    const [users] = await pool.execute(
      `SELECT id, name, email, reset_password_expires 
       FROM users 
       WHERE email = ? 
         AND reset_password_token = ? 
         AND reset_password_expires > NOW()`,
      [email, resetTokenHash]
    );
    
    await pool.end();
    
    if (users.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid or expired reset token'
      });
    }
    
    const user = users[0];
    
    res.json({
      success: true,
      message: 'Token is valid',
      user: {
        email: user.email,
        name: user.name
      },
      expiresAt: user.reset_password_expires
    });
    
  } catch (error) {
    console.error('Verify token error:', error);
    if (pool) await pool.end();
    res.status(500).json({
      success: false,
      error: 'Failed to verify token'
    });
  }
});

// Reset password
router.post('/reset-password', async (req, res) => {
  console.log('🎯 STANDALONE Reset password endpoint called');
  
  const { token, email, password, confirmPassword, company } = req.body;
  
  // Validate all fields
  if (!token || !email || !password || !confirmPassword || !company) {
    return res.status(400).json({
      success: false,
      error: 'All fields are required',
      received: {
        token: !!token,
        email: !!email,
        password: !!password,
        confirmPassword: !!confirmPassword,
        company: !!company
      }
    });
  }
  
  if (password.length < 6) {
    return res.status(400).json({
      success: false,
      error: 'Password must be at least 6 characters'
    });
  }
  
  if (password !== confirmPassword) {
    return res.status(400).json({
      success: false,
      error: 'Passwords do not match'
    });
  }
  
  let pool;
  try {
    pool = createPool(company);
    
    // Hash token for comparison
    const resetTokenHash = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');
    
    // Find user with valid token
    const [users] = await pool.execute(
      `SELECT id, name, email 
       FROM users 
       WHERE email = ? 
         AND reset_password_token = ? 
         AND reset_password_expires > NOW()`,
      [email, resetTokenHash]
    );
    
    if (users.length === 0) {
      await pool.end();
      return res.status(400).json({
        success: false,
        error: 'Invalid or expired reset token'
      });
    }
    
    const user = users[0];
    
    // Hash new password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);
    
    // Update password and clear token
    await pool.execute(
      `UPDATE users 
       SET password = ?, 
           reset_password_token = NULL, 
           reset_password_expires = NULL,
           updatedAt = NOW()
       WHERE id = ?`,
      [hashedPassword, user.id]
    );
    
    await pool.end();
    
    console.log(`✅ Password reset successful for: ${user.email}`);
    
    res.json({
      success: true,
      message: 'Password has been reset successfully! You can now login with your new password.',
      user: {
        email: user.email,
        name: user.name
      }
    });
    
  } catch (error) {
    console.error('Reset password error:', error);
    if (pool) await pool.end();
    res.status(500).json({
      success: false,
      error: 'Failed to reset password'
    });
  }
});

// Health check
router.get('/health', (req, res) => {
  res.json({
    success: true,
    service: 'Standalone Password Reset Service',
    status: 'running',
    endpoints: [
      'POST /forgot-password',
      'POST /verify-token', 
      'POST /reset-password',
      'GET /health'
    ],
    timestamp: new Date().toISOString()
  });
});

export default router;
import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import mysql from 'mysql2/promise';
import { sendPasswordResetEmail } from '../utils/emailConfig.js';

const router = express.Router();

// Create database pool
const createPool = (databaseName) => {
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

// Forgot password endpoint
router.post('/forgot-password', async (req, res) => {
  console.log('🎯 PASSWORD RESET REQUEST RECEIVED');
  console.log('📦 Request body:', req.body);
  
  let { email, companyDatabase } = req.body;
  
  if (!email || !companyDatabase) {
    return res.status(400).json({
      success: false,
      error: 'Email and company database are required',
      received: { 
        email: email || 'MISSING', 
        companyDatabase: companyDatabase || 'MISSING' 
      }
    });
  }
  
  // Clean inputs
  email = email.trim().toLowerCase();
  companyDatabase = companyDatabase.trim();
  
  console.log(`🔍 Processing reset for: ${email} in ${companyDatabase}`);
  
  let pool;
  try {
    // Create database connection
    pool = createPool(companyDatabase);
    console.log(`✅ Connected to database: ${companyDatabase}`);
    
    // Check if user exists
    const [users] = await pool.execute(
      'SELECT id, name, email, status FROM users WHERE email = ?',
      [email]
    );
    
    console.log(`📊 Found ${users.length} user(s) with email: ${email}`);
    
    if (users.length === 0) {
      await pool.end();
      // Security: Don't reveal if user doesn't exist
      return res.json({
        success: true,
        message: 'If a user with this email exists, a password reset link will be sent.',
        note: 'Check server console for reset link in development mode'
      });
    }
    
    const user = users[0];
    
    // Check if user is active
    if (user.status !== 'active') {
      await pool.end();
      return res.status(400).json({
        success: false,
        error: 'Account is inactive. Please contact administrator.'
      });
    }
    
    // Generate reset token
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = crypto
      .createHash('sha256')
      .update(resetToken)
      .digest('hex');
    
    // Set expiration (1 hour)
    const resetTokenExpires = new Date(Date.now() + 60 * 60 * 1000);
    
    console.log(`🔐 Generated token for user: ${user.name} (ID: ${user.id})`);
    console.log(`⏰ Token expires: ${resetTokenExpires.toLocaleString()}`);
    
    // Store in database
    await pool.execute(
      `UPDATE users 
       SET reset_password_token = ?, 
           reset_password_expires = ?, 
           updatedAt = NOW()
       WHERE id = ?`,
      [resetTokenHash, resetTokenExpires, user.id]
    );
    
    console.log(`✅ Token stored in database for user ${user.id}`);
    
    await pool.end();
    
    // Get company name
    const companyName = companyDatabase.replace('_task_db', '').toUpperCase();
    
    // Create reset URL
    const frontendUrl = process.env.FRONTEND_URL || 'https://tasktrackerjaydeep.netlify.app';
    const resetUrl = `${frontendUrl}/reset-password?token=${resetToken}&email=${encodeURIComponent(email)}&company=${encodeURIComponent(companyDatabase)}`;
    
    console.log('\n📧 ====== PASSWORD RESET INFORMATION ======');
    console.log(`👤 User: ${user.name} <${user.email}>`);
    console.log(`🏢 Company: ${companyName} (${companyDatabase})`);
    console.log(`🔑 Token (first 20 chars): ${resetToken.substring(0, 20)}...`);
    console.log(`⏰ Expires: ${resetTokenExpires.toLocaleString()}`);
    console.log(`\n🔗 RESET URL:`);
    console.log(resetUrl);
    console.log('\n📝 TO TEST:');
    console.log(`1. Copy the URL above`);
    console.log(`2. Paste in browser address bar`);
    console.log(`3. Set your new password`);
    console.log('=============================================\n');
    
    // Send email (will log to console if SMTP not configured)
    console.log('📤 Attempting to send email...');
    const emailResult = await sendPasswordResetEmail(
      email, 
      resetUrl, 
      user.name, 
      companyName
    );
    
    console.log(`📨 Email result: ${emailResult.mode}`);
    
    res.json({
      success: true,
      message: 'Password reset link generated successfully!',
      emailSent: emailResult.mode !== 'console',
      mode: emailResult.mode,
      note: emailResult.mode === 'console' ? 
        'Check server console above for reset link (development mode)' :
        'Reset link has been sent to your email',
      resetUrl: emailResult.mode === 'console' ? resetUrl : undefined,
      expiresAt: resetTokenExpires.toISOString(),
      user: {
        name: user.name,
        email: user.email
      }
    });
    
  } catch (error) {
    console.error('❌ PASSWORD RESET ERROR:', error);
    console.error('Stack trace:', error.stack);
    
    if (pool) {
      try {
        await pool.end();
        console.log('✅ Database connection closed');
      } catch (e) {
        console.error('Error closing pool:', e);
      }
    }
    
    let errorMessage = 'Failed to process password reset';
    
    if (error.code === 'ER_BAD_DB_ERROR') {
      errorMessage = `Database '${companyDatabase}' not found. Please check the database name.`;
    } else if (error.code === 'ER_ACCESS_DENIED_ERROR') {
      errorMessage = 'Database access denied. Please check database credentials.';
    } else if (error.code === 'ER_NO_SUCH_TABLE') {
      errorMessage = `Table 'users' not found in database '${companyDatabase}'.`;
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
  console.log('🔍 VERIFYING RESET TOKEN');
  const { token, email, company } = req.body;
  
  if (!token || !email || !company) {
    return res.status(400).json({
      success: false,
      error: 'Token, email, and company are required'
    });
  }
  
  console.log(`Verifying token for ${email} in ${company}`);
  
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
      `SELECT id, name, email, reset_password_expires 
       FROM users 
       WHERE email = ? 
         AND reset_password_token = ? 
         AND reset_password_expires > NOW()`,
      [email, resetTokenHash]
    );
    
    await pool.end();
    
    if (users.length === 0) {
      console.log('❌ Invalid or expired token');
      return res.status(400).json({
        success: false,
        error: 'Invalid or expired reset token'
      });
    }
    
    const user = users[0];
    console.log(`✅ Token verified for user: ${user.name}`);
    
    res.json({
      success: true,
      message: 'Token is valid',
      user: {
        name: user.name,
        email: user.email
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
  console.log('🔄 RESETTING PASSWORD');
  const { token, email, password, confirmPassword, company } = req.body;
  
  // Validate all fields
  if (!token || !email || !password || !confirmPassword || !company) {
    return res.status(400).json({
      success: false,
      error: 'All fields are required'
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
  
  console.log(`Resetting password for ${email} in ${company}`);
  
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
      console.log('❌ Invalid or expired token during password reset');
      return res.status(400).json({
        success: false,
        error: 'Invalid or expired reset token'
      });
    }
    
    const user = users[0];
    console.log(`✅ User found: ${user.name}, resetting password...`);
    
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

// Health check endpoint
router.get('/health', (req, res) => {
  res.json({
    success: true,
    service: 'Password Reset Service',
    status: 'active',
    timestamp: new Date().toISOString(),
    endpoints: {
      forgot_password: 'POST /forgot-password',
      verify_token: 'POST /verify-token',
      reset_password: 'POST /reset-password',
      health: 'GET /health'
    }
  });
});

// Test endpoint
router.get('/test', (req, res) => {
  res.json({
    success: true,
    message: 'Password reset API is working!',
    timestamp: new Date().toISOString()
  });
});

export default router;
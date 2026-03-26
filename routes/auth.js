// backend/routes/auth.js
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import { sendPasswordResetEmail } from '../utils/emailService.js'; // Make sure this exists

const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET || 'your-jwt-secret-key-change-in-production';

// Define documents path
const DOCUMENTS_PATH = process.env.DOCUMENTS_PATH || path.join(process.cwd(), 'uploads', 'documents');

// Ensure directory exists
if (!fs.existsSync(DOCUMENTS_PATH)) {
  fs.mkdirSync(DOCUMENTS_PATH, { recursive: true });
  console.log(`📁 Created documents directory: ${DOCUMENTS_PATH}`);
}

// Define storage configuration for uploaded files
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, DOCUMENTS_PATH);
  },
  filename: function (req, file, cb) {
    // Generate unique filename with original extension
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, file.fieldname + '-' + uniqueSuffix + ext);
  }
});

const fileFilter = (req, file, cb) => {
  const allowedMimes = {
    'image/jpeg': true,
    'image/jpg': true,
    'image/png': true,
    'image/gif': true,
    'application/pdf': true
  };
  
  if (allowedMimes[file.mimetype]) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPEG, PNG, GIF, and PDF files are allowed.'), false);
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  }
});

// Apply company database switching to auth routes
router.use(switchCompanyDatabase);

// Test database connection
router.get('/test', async (req, res) => {
  try {
    const [rows] = await req.companyPool.execute('SELECT 1 as test');
    res.json({ 
      message: '✅ Auth API is working!', 
      database: 'Connected successfully',
      test: rows[0].test 
    });
  } catch (error) {
    res.status(500).json({ error: 'Database connection failed: ' + error.message });
  }
});

// Forgot password route
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    
    console.log('🔐 Forgot password request for email:', email);

    if (!email) {
      return res.status(400).json({ error: 'Email is required' });
    }

    // Find user by email (check both active and inactive for password reset)
    const [users] = await req.companyPool.execute(
      'SELECT id, name, email, status FROM users WHERE email = ?',
      [email]
    );

    if (users.length === 0) {
      // Don't reveal that user doesn't exist (security best practice)
      console.log('⚠️ User not found with email:', email);
      return res.json({
        success: true,
        message: 'If a user exists with this email, a password reset link will be sent.'
      });
    }

    const user = users[0];

    // Generate reset token
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = crypto
      .createHash('sha256')
      .update(resetToken)
      .digest('hex');

    // Set expiration (1 hour from now)
    const resetTokenExpires = new Date(Date.now() + 60 * 60 * 1000);

    // Store token hash and expiry in database
    await req.companyPool.execute(
      `UPDATE users 
       SET reset_password_token = ?, reset_password_expires = ?, updatedAt = NOW()
       WHERE id = ?`,
      [resetTokenHash, resetTokenExpires, user.id]
    );

    // Get company info for email
    const companyDatabase = req.companyDatabase;
    const companyName = companyDatabase.replace('_task_db', '').toUpperCase();

    // Create reset URL
    const resetUrl = `${process.env.FRONTEND_URL || 'https://tasktrackerjaydeep.netlify.app'}/reset-password?token=${resetToken}&email=${encodeURIComponent(user.email)}`;

    // Send email (with fallback to console for development)
    try {
      await sendPasswordResetEmail(user.email, resetUrl, user.name, companyName);
      console.log(`✅ Password reset email sent to: ${user.email}`);
    } catch (emailError) {
      console.error('❌ Email sending failed, using fallback:', emailError.message);
      
      // Fallback: Log the reset URL to console for development
      console.log('\n📧 PASSWORD RESET LINK (Development Mode):');
      console.log('===========================================');
      console.log(`To: ${user.email}`);
      console.log(`Subject: Password Reset for ${companyName}`);
      console.log(`Reset Link: ${resetUrl}`);
      console.log('===========================================\n');
    }

    res.json({
      success: true,
      message: 'Password reset link sent successfully',
      note: process.env.NODE_ENV === 'development' ? 'Check server console for reset link in development mode' : undefined
    });

  } catch (error) {
    console.error('❌ Error in forgot password:', error);
    res.status(500).json({ 
      error: 'Failed to process forgot password request',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Verify reset token
router.post('/verify-reset-token', async (req, res) => {
  try {
    const { token, email } = req.body;

    console.log('🔐 Verifying reset token for email:', email);

    if (!token || !email) {
      return res.status(400).json({ error: 'Token and email are required' });
    }

    // Hash the token to compare with stored hash
    const resetTokenHash = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    // Find user with valid reset token
    const [users] = await req.companyPool.execute(
      `SELECT id, name, email, reset_password_expires 
       FROM users 
       WHERE email = ? 
         AND reset_password_token = ? 
         AND reset_password_expires > NOW()`,
      [email, resetTokenHash]
    );

    if (users.length === 0) {
      return res.status(400).json({ 
        error: 'Invalid or expired reset token. Please request a new password reset.' 
      });
    }

    const user = users[0];

    res.json({
      success: true,
      message: 'Token is valid',
      email: user.email,
      name: user.name
    });

  } catch (error) {
    console.error('❌ Error verifying reset token:', error);
    res.status(500).json({ 
      error: 'Failed to verify reset token',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Reset password
router.post('/reset-password', async (req, res) => {
  try {
    const { token, email, password } = req.body;

    console.log('🔐 Resetting password for email:', email);

    if (!token || !email || !password) {
      return res.status(400).json({ error: 'Token, email, and password are required' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    // Hash the token to compare with stored hash
    const resetTokenHash = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    // Find user with valid reset token
    const [users] = await req.companyPool.execute(
      `SELECT id, name, email, reset_password_expires 
       FROM users 
       WHERE email = ? 
         AND reset_password_token = ? 
         AND reset_password_expires > NOW()`,
      [email, resetTokenHash]
    );

    if (users.length === 0) {
      return res.status(400).json({ 
        error: 'Invalid or expired reset token. Please request a new password reset.' 
      });
    }

    const user = users[0];

    // Hash the new password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Update password and clear reset token
    await req.companyPool.execute(
      `UPDATE users 
       SET password = ?, 
           reset_password_token = NULL, 
           reset_password_expires = NULL,
           updatedAt = NOW()
       WHERE id = ?`,
      [hashedPassword, user.id]
    );

    // Log the password reset
    await req.companyPool.execute(
      `INSERT INTO user_activity_logs 
       (user_id, user_name, login_time, login_purpose, status)
       VALUES (?, ?, NOW(), 'password_reset', 'logged_out')`,
      [user.id, user.name]
    );

    console.log(`✅ Password reset successful for user: ${user.email}`);

    res.json({
      success: true,
      message: 'Password has been reset successfully. You can now login with your new password.',
      email: user.email
    });

  } catch (error) {
    console.error('❌ Error resetting password:', error);
    res.status(500).json({ 
      error: 'Failed to reset password',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Register route - UPDATED FOR NETWORK STORAGE
router.post('/register', upload.fields([
  { name: 'profile_photo', maxCount: 1 },
  { name: 'pan_card', maxCount: 1 },
  { name: 'aadhar_card', maxCount: 1 }
]), async (req, res) => {
  try {
    console.log('👤 User registration request with documents:', {
      body: req.body,
      files: req.files ? Object.keys(req.files) : 'No files',
      storagePath: DOCUMENTS_PATH
    });
    
    const { name, email, mobile, userId, password, role = 'user', pan_card_number, aadhar_card_number } = req.body;
    const files = req.files;

    // Validate input
    if (!name || !email || !mobile || !userId || !password) {
      return res.status(400).json({ 
        error: 'All fields are required: name, email, mobile, userId, and password' 
      });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    // Validate mobile number format
    const mobileRegex = /^[0-9]{10}$/;
    if (!mobileRegex.test(mobile)) {
      return res.status(400).json({ error: 'Mobile number must be 10 digits' });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }

    // Validate PAN card number if provided
    if (pan_card_number && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan_card_number)) {
      return res.status(400).json({ error: 'Invalid PAN card number format' });
    }

    // Validate Aadhar card number if provided
    if (aadhar_card_number && !/^\d{12}$/.test(aadhar_card_number)) {
      return res.status(400).json({ error: 'Invalid Aadhar card number format' });
    }

    // Check if user already exists with email or user ID
    const [existingUsers] = await req.companyPool.execute(
      'SELECT id FROM users WHERE email = ? OR user_id = ?',
      [email, userId]
    );

    if (existingUsers.length > 0) {
      return res.status(400).json({ error: 'User with this email or user ID already exists' });
    }

    // Hash password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Prepare document URLs - using /uploads/ path for web access
    let profile_photo_url = null;
    let pan_card_url = null;
    let aadhar_card_url = null;

    // Handle uploaded files
    if (files) {
      if (files.profile_photo) {
        profile_photo_url = `/uploads/documents/${files.profile_photo[0].filename}`;
        console.log(`✅ Profile photo saved: ${files.profile_photo[0].filename}`);
      }
      if (files.pan_card) {
        pan_card_url = `/uploads/documents/${files.pan_card[0].filename}`;
        console.log(`✅ PAN card saved: ${files.pan_card[0].filename}`);
      }
      if (files.aadhar_card) {
        aadhar_card_url = `/uploads/documents/${files.aadhar_card[0].filename}`;
        console.log(`✅ Aadhar card saved: ${files.aadhar_card[0].filename}`);
      }
    }

    // Create user with document fields
    const [result] = await req.companyPool.execute(
      `INSERT INTO users 
       (name, email, mobile, user_id, password, role, 
        profile_photo_url, pan_card_url, aadhar_card_url, 
        pan_card_number, aadhar_card_number, createdAt) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        name, email, mobile, userId, hashedPassword, role,
        profile_photo_url, pan_card_url, aadhar_card_url,
        pan_card_number || null, aadhar_card_number || null
      ]
    );

    // Generate JWT token
    const token = jwt.sign(
      { 
        userId: result.insertId, 
        userCustomId: userId,
        email: email, 
        role: role,
        name: name
      },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    // Get the created user with document fields
    const [users] = await req.companyPool.execute(
      `SELECT id, user_id, name, email, mobile, role, status, permissions,
              profile_photo_url, pan_card_url, aadhar_card_url,
              pan_card_number, aadhar_card_number, documents_updated_at,
              createdAt 
       FROM users WHERE id = ?`, 
      [result.insertId]
    );

    const user = users[0];

    // Parse permissions safely
    let userPermissions = {
      canAccessTasks: true,
      canAccessMIS: true,
      canAccessLeave: true,
      canSubmitReports: true,
      canViewDashboard: true
    };

    if (user.permissions) {
      try {
        let parsed = user.permissions;
        if (typeof parsed === 'string') {
          parsed = JSON.parse(parsed);
          if (typeof parsed === 'string') {
            parsed = JSON.parse(parsed);
          }
        }
        userPermissions = { ...userPermissions, ...parsed };
      } catch (error) {
        console.error('Error parsing permissions during registration:', error);
      }
    }

    console.log('✅ User registered successfully with documents:', {
      id: user.id,
      email: user.email,
      documents: {
        profile_photo: !!user.profile_photo_url,
        pan_card: !!user.pan_card_url,
        aadhar_card: !!user.aadhar_card_url
      },
      storage_location: DOCUMENTS_PATH
    });

    res.status(201).json({
      message: 'User registered successfully',
      user: {
        id: user.id,
        userId: user.user_id,
        name: user.name,
        email: user.email,
        mobile: user.mobile,
        role: user.role,
        status: user.status,
        permissions: userPermissions,
        profile_photo_url: user.profile_photo_url,
        pan_card_url: user.pan_card_url,
        aadhar_card_url: user.aadhar_card_url,
        pan_card_number: user.pan_card_number,
        aadhar_card_number: user.aadhar_card_number,
        documents_updated_at: user.documents_updated_at,
        createdAt: user.createdAt
      },
      token: token,
      storage_location: DOCUMENTS_PATH
    });

  } catch (error) {
    console.error('❌ Error registering user:', error);
    
    // Delete uploaded files if registration failed
    if (req.files) {
      Object.values(req.files).forEach(fileArray => {
        fileArray.forEach(file => {
          const filePath = `${DOCUMENTS_PATH}\\${file.filename}`;
          if (fs.existsSync(filePath)) {
            try {
              fs.unlinkSync(filePath);
              console.log(`🗑️ Cleaned up file: ${file.filename}`);
            } catch (cleanupError) {
              console.error(`❌ Error cleaning up file: ${cleanupError.message}`);
            }
          }
        });
      });
    }
    
    res.status(500).json({ 
      error: 'Failed to register user: ' + error.message,
      code: error.code
    });
  }
});

// Login route
router.post('/login', async (req, res) => {
  try {
    console.log('🔐 User login request:', { login: req.body.login });
    
    const { login, password } = req.body;

    // Validate input
    if (!login || !password) {
      return res.status(400).json({ error: 'Login ID/Email and password are required' });
    }

    // Find user by email or user_id - ONLY ACTIVE USERS
    const [users] = await req.companyPool.execute(
      'SELECT * FROM users WHERE (email = ? OR user_id = ?) AND status = "active"',
      [login, login]
    );

    if (users.length === 0) {
      console.log('❌ Login failed: Invalid credentials or inactive account');
      return res.status(401).json({ 
        error: 'Invalid login ID/email, password, or account is inactive' 
      });
    }

    const user = users[0];

    // Check password
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      console.log('❌ Login failed: Invalid password');
      return res.status(401).json({ error: 'Invalid login ID/email or password' });
    }

    // Parse permissions
    let permissions = {
      canAccessTasks: true,
      canAccessMIS: true,
      canAccessLeave: true,
      canSubmitReports: true,
      canViewDashboard: true,
      canAccessExpenses: true,
      canSubmitExpenses: true,
      canViewExpenses: true
    };
    
    if (user.permissions) {
      try {
        let parsed = user.permissions;
        if (typeof parsed === 'string') {
          parsed = JSON.parse(parsed);
          if (typeof parsed === 'string') {
            parsed = JSON.parse(parsed);
          }
        }
        permissions = { ...permissions, ...parsed };
      } catch (error) {
        console.error('Error parsing permissions during login:', error);
      }
    }

    // Generate JWT token
    const token = jwt.sign(
      { 
        userId: user.id, 
        userCustomId: user.user_id,
        email: user.email, 
        role: user.role,
        name: user.name,
        status: user.status
      },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    // Return user data (without password)
    const userResponse = {
      id: user.id,
      userId: user.user_id,
      name: user.name,
      email: user.email,
      mobile: user.mobile,
      role: user.role,
      status: user.status,
      permissions: permissions,
      profile_photo_url: user.profile_photo_url,
      pan_card_url: user.pan_card_url,
      aadhar_card_url: user.aadhar_card_url,
      pan_card_number: user.pan_card_number,
      aadhar_card_number: user.aadhar_card_number,
      documents_updated_at: user.documents_updated_at,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt
    };

    console.log('✅ User logged in successfully:', user.email);
    
    res.json({
      message: 'Login successful',
      user: userResponse,
      token: token
    });

  } catch (error) {
    console.error('❌ Error logging in:', error);
    res.status(500).json({ 
      error: 'Failed to login: ' + (error.message || 'Internal server error')
    });
  }
});

export default router;
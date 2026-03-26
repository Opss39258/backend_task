// backend/routes/invitations.js - COMPLETE WITH EMAIL FUNCTIONALITY
import express from 'express';
import mysql from 'mysql2/promise';
import { 
  sendInvitationEmail, 
  sendInvitationFallback, 
  verifyEmailConfig, 
  getEmailServiceStatus,
  sendTestEmail,
  sendPasswordResetEmail 
} from '../utils/emailService.js';

import { switchCompanyDatabase, verifyCompanyAccess } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';
import jwt from 'jwt-simple';

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'your-jwt-secret-key-change-in-production';

// Generate invitation token
const generateInvitationToken = (email, companyId, invitedBy, userId, role = 'user') => {
  return jwt.encode(
    {
      email,
      companyId,
      invitedBy,
      userId,
      role,
      type: 'invitation',
      exp: Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60) // 7 days
    },
    JWT_SECRET
  );
};

// Verify invitation token
export const verifyInvitationToken = (token) => {
  try {
    const decoded = jwt.decode(token, JWT_SECRET);
    
    // Check if token is expired
    if (decoded.exp && Date.now() >= decoded.exp * 1000) {
      throw new Error('Invitation token has expired');
    }
    
    if (decoded.type !== 'invitation') {
      throw new Error('Invalid token type');
    }
    
    return decoded;
  } catch (error) {
    console.error('Token verification error:', error);
    throw new Error('Invalid or expired invitation token');
  }
};

// Check email configuration endpoint
router.get('/email-status', async (req, res) => {
  try {
    const status = getEmailServiceStatus();
    
    res.json({
      ...status,
      message: status.configured ? 'Email service is ready' : 'Email service not configured',
      instructions: !status.configured ? 'Set SMTP_USER and SMTP_PASS in .env file' : undefined,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      configured: false,
      error: error.message
    });
  }
});

// Send test email endpoint
router.post('/send-test-email', switchCompanyDatabase, authenticateToken, verifyCompanyAccess, async (req, res) => {
  try {
    const { email } = req.body;
    const currentUser = req.user;

    if (currentUser.role !== 'admin') {
      return res.status(403).json({ 
        error: 'Only administrators can send test emails' 
      });
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Valid email is required' });
    }

    console.log(`📧 Sending test email to: ${email}`);
    const result = await sendTestEmail(email);

    res.json({
      success: true,
      message: 'Test email sent successfully',
      to: email,
      mode: result.mode,
      note: result.mode === 'console' ? 'Check server console for email content' : 'Email sent via SMTP'
    });

  } catch (error) {
    console.error('❌ Error sending test email:', error);
    res.status(500).json({ 
      error: 'Failed to send test email',
      details: error.message 
    });
  }
});

// Send invitation email
// Send invitation route
router.post('/send-invitation', switchCompanyDatabase, authenticateToken, verifyCompanyAccess, async (req, res) => {
  try {
    const { email, userId, role = 'user' } = req.body;
    const currentUser = req.user;
    
    console.log('🎨 Sending beautiful invitation request:', { 
      email, 
      userId,
      role, 
      admin: currentUser.name,
      company: req.company
    });

    // Check if current user is admin
    if (currentUser.role !== 'admin') {
      return res.status(403).json({ 
        error: 'Only administrators can send invitations' 
      });
    }

    // Validate email
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Valid email is required' });
    }

    // Validate userId
    if (!userId || userId.trim().length < 3) {
      return res.status(400).json({ error: 'Valid User ID is required (minimum 3 characters)' });
    }

    // Get company data
    let company = req.company;
    
    if (!company || !company.companyId) {
      return res.status(400).json({ 
        error: 'Company context is required to send invitations. Please ensure you are logged into a company.' 
      });
    }

    // Check if user already exists
    const [existingUsers] = await req.companyPool.execute(
      'SELECT id FROM users WHERE email = ? OR user_id = ?',
      [email, userId]
    );

    if (existingUsers.length > 0) {
      return res.status(400).json({ 
        error: 'User with this email or User ID already exists' 
      });
    }

    // Generate invitation token
    const invitationToken = generateInvitationToken(
      email,
      company.companyId,
      currentUser.id,
      userId,
      role
    );

    // Check email configuration
    const emailConfigured = await verifyEmailConfig();
    
    let emailSent = false;
    let emailMethod = 'none';
    let emailError = null;

    // Try to send beautiful email if configured
    if (emailConfigured) {
      try {
        await sendInvitationEmail(
          email,
          invitationToken,
          company.companyName,
          currentUser.name,
          userId
        );
        emailSent = true;
        emailMethod = 'smtp';
        console.log(`✅ Beautiful invitation email sent via SMTP to: ${email}`);
      } catch (emailErr) {
        console.error('❌ Email sending failed:', emailErr.message);
        emailError = emailErr.message;
        // Fall back to console method
        await sendInvitationFallback(
          email,
          invitationToken,
          company.companyName,
          currentUser.name,
          userId
        );
        emailSent = true;
        emailMethod = 'fallback';
        console.log(`✅ Invitation created (fallback) for: ${email} with User ID: ${userId}`);
      }
    } else {
      // Use fallback method
      await sendInvitationFallback(
        email,
        invitationToken,
        company.companyName,
        currentUser.name,
        userId
      );
      emailSent = true;
      emailMethod = 'fallback';
      console.log(`✅ Invitation created (fallback) for: ${email} with User ID: ${userId}`);
    }

    // Store invitation in database
    try {
      await req.companyPool.execute(
        `INSERT INTO invitations (email, user_id, token, invited_by, status, expires_at) 
         VALUES (?, ?, ?, ?, 'pending', DATE_ADD(NOW(), INTERVAL 7 DAY))`,
        [email, userId, invitationToken, currentUser.id]
      );
      console.log(`✅ Invitation stored in database for: ${email}`);
    } catch (dbError) {
      console.error('❌ Error storing invitation in database:', dbError.message);
    }

    res.json({
      success: true,
      message: 'Beautiful invitation sent successfully! 🎉',
      email: email,
      userId: userId,
      role: role,
      method: emailMethod,
      emailSent: emailSent,
      emailError: emailError,
      company: company.companyName,
      expiresIn: '7 days',
      note: emailMethod === 'fallback' ? 
        'Email service not configured. Check server console for beautiful invitation link. ✨' : 
        '🎨 Beautiful email sent successfully! Check the recipient\'s inbox.'
    });

  } catch (error) {
    console.error('❌ Error sending invitation:', error);
    
    res.status(500).json({ 
      success: false,
      error: 'Failed to send invitation',
      details: error.message,
      code: error.code
    });
  }
});

// Verify invitation route
router.get('/verify-invitation/:token', async (req, res) => {
  try {
    const { token } = req.params;
    console.log('🔍 Verifying invitation token:', token);

    const decoded = verifyInvitationToken(token);
    console.log('✅ Token decoded successfully:', decoded);
    
    // Get company details from the main database
    const mainPool = mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      database: 'task_master'
    });
    
    const [companies] = await mainPool.execute(
      'SELECT CompanyID, CompanyName, DatabaseName FROM company_details WHERE CompanyID = ?',
      [decoded.companyId]
    );
    
    await mainPool.end();
    
    if (companies.length === 0) {
      return res.status(400).json({
        valid: false,
        error: 'Company not found'
      });
    }
    
    const company = companies[0];
    
    res.json({
      valid: true,
      email: decoded.email,
      userId: decoded.userId,
      companyId: decoded.companyId,
      companyName: company.CompanyName,
      databaseName: company.DatabaseName,
      invitedBy: decoded.invitedBy,
      role: decoded.role
    });

  } catch (error) {
    console.error('❌ Token verification failed:', error);
    res.status(400).json({
      valid: false,
      error: error.message
    });
  }
});

// Get pending invitations
router.get('/pending-invitations', switchCompanyDatabase, authenticateToken, verifyCompanyAccess, async (req, res) => {
  try {
    const currentUser = req.user;

    if (currentUser.role !== 'admin') {
      return res.status(403).json({ 
        error: 'Only administrators can view pending invitations' 
      });
    }

    // Get pending invitations from database
    const [invitations] = await req.companyPool.execute(
      `SELECT i.*, u.name as invited_by_name 
       FROM invitations i 
       LEFT JOIN users u ON i.invited_by = u.id 
       WHERE i.status = 'pending' AND i.expires_at > NOW()
       ORDER BY i.created_at DESC`
    );

    res.json({
      success: true,
      invitations: invitations,
      count: invitations.length
    });

  } catch (error) {
    console.error('❌ Error fetching pending invitations:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch pending invitations' 
    });
  }
});

export default router;
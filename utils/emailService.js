// backend/utils/emailService.js
import nodemailer from 'nodemailer';
import dotenv from 'dotenv';

dotenv.config();

// Email configuration
const emailConfig = {
  service: 'gmail',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
};

// Check if email is configured
export const isEmailConfigured = () => {
  return process.env.SMTP_USER && process.env.SMTP_PASS;
};

// Create transporter
const createTransporter = () => {
  if (!isEmailConfigured()) {
    return null;
  }

  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
};

// Send password reset email
export const sendPasswordResetEmail = async (toEmail, resetUrl, userName, companyName) => {
  const transporter = createTransporter();
  
  if (!transporter) {
    // Fallback to console log
    console.log('\n📧 ====== PASSWORD RESET EMAIL (DEVELOPMENT MODE) ======');
    console.log(`To: ${toEmail}`);
    console.log(`Subject: Password Reset Request - ${companyName}`);
    console.log(`Hello ${userName},`);
    console.log(`You requested a password reset for your ${companyName} account.`);
    console.log(`Reset Link: ${resetUrl}`);
    console.log('This link will expire in 1 hour.');
    console.log('If you did not request this, please ignore this email.');
    console.log('================================================\n');
    return;
  }

  const mailOptions = {
    from: `"${companyName} Support" <${process.env.SMTP_USER}>`,
    to: toEmail,
    subject: `Password Reset Request - ${companyName}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background: #4F46E5; color: white; padding: 20px; text-align: center; border-radius: 10px 10px 0 0; }
          .content { background: #f9f9f9; padding: 30px; border-radius: 0 0 10px 10px; }
          .button { display: inline-block; background: #4F46E5; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; }
          .footer { margin-top: 30px; padding-top: 20px; border-top: 1px solid #ddd; font-size: 12px; color: #666; }
          .warning { background: #fff3cd; border: 1px solid #ffeaa7; padding: 15px; border-radius: 5px; margin: 20px 0; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h2>Password Reset Request</h2>
          </div>
          <div class="content">
            <p>Hello <strong>${userName}</strong>,</p>
            <p>You requested a password reset for your <strong>${companyName}</strong> account.</p>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${resetUrl}" class="button">Reset Your Password</a>
            </div>
            
            <p>Or copy and paste this link in your browser:</p>
            <p style="word-break: break-all; background: #eee; padding: 10px; border-radius: 5px;">${resetUrl}</p>
            
            <div class="warning">
              <p><strong>⚠️ Important:</strong> This link will expire in 1 hour.</p>
              <p>If you did not request a password reset, please ignore this email or contact support if you have concerns.</p>
            </div>
            
            <p>Best regards,<br>The ${companyName} Team</p>
            
            <div class="footer">
              <p>This is an automated message, please do not reply to this email.</p>
              <p>If you need assistance, contact your system administrator.</p>
            </div>
          </div>
        </div>
      </body>
      </html>
    `,
    text: `
Password Reset Request - ${companyName}

Hello ${userName},

You requested a password reset for your ${companyName} account.

Reset Link: ${resetUrl}

This link will expire in 1 hour.

If you did not request this, please ignore this email.

Best regards,
The ${companyName} Team
    `
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ Password reset email sent to ${toEmail}: ${info.messageId}`);
    return info;
  } catch (error) {
    console.error('❌ Failed to send email:', error);
    // Fallback to console
    console.log('\n📧 ====== PASSWORD RESET EMAIL FALLBACK ======');
    console.log(`To: ${toEmail}`);
    console.log(`Reset Link: ${resetUrl}`);
    console.log('============================================\n');
    throw error;
  }
};

// Send invitation email
export const sendInvitationEmail = async (toEmail, invitationToken, companyName, inviterName, userId) => {
  const invitationUrl = `https://tasktrackerjaydeep.netlify.app/accept-invitation?token=${invitationToken}`;
  const transporter = createTransporter();
  
  if (!transporter) {
    console.log('\n📧 ====== INVITATION EMAIL (DEVELOPMENT MODE) ======');
    console.log(`To: ${toEmail}`);
    console.log(`Subject: You're Invited to Join ${companyName}`);
    console.log(`Invitation Link: ${invitationUrl}`);
    console.log(`User ID: ${userId}`);
    console.log('==================================================\n');
    return;
  }

  const mailOptions = {
    from: `"${companyName}" <${process.env.SMTP_USER}>`,
    to: toEmail,
    subject: `You're Invited to Join ${companyName}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 40px 20px; text-align: center; }
          .content { background: white; padding: 30px; }
          .button { display: inline-block; background: #667eea; color: white; padding: 15px 30px; text-decoration: none; border-radius: 30px; font-weight: bold; }
          .details { background: #f8f9fa; padding: 20px; border-radius: 10px; margin: 20px 0; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>You're Invited! 🎉</h1>
            <p>Join ${companyName} on TaskTracker</p>
          </div>
          <div class="content">
            <p>Hello,</p>
            <p>You have been invited by <strong>${inviterName}</strong> to join <strong>${companyName}</strong> on the TaskTracker platform.</p>
            
            <div class="details">
              <p><strong>Your User ID:</strong> ${userId}</p>
              <p><strong>Invited by:</strong> ${inviterName}</p>
              <p><strong>Company:</strong> ${companyName}</p>
            </div>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${invitationUrl}" class="button">Accept Invitation</a>
            </div>
            
            <p>This invitation link will expire in 7 days.</p>
            <p>If you have any questions, please contact your inviter or system administrator.</p>
          </div>
        </div>
      </body>
      </html>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log(`✅ Invitation email sent to ${toEmail}`);
  } catch (error) {
    console.error('❌ Failed to send invitation email:', error);
    throw error;
  }
};

// Send test email
export const sendTestEmail = async (toEmail) => {
  const transporter = createTransporter();
  
  if (!transporter) {
    console.log('\n📧 ====== TEST EMAIL (DEVELOPMENT MODE) ======');
    console.log(`To: ${toEmail}`);
    console.log(`Subject: Test Email from TaskTracker`);
    console.log('Body: This is a test email from TaskTracker backend.');
    console.log('===============================================\n');
    return { success: true, mode: 'console' };
  }

  const mailOptions = {
    from: `"TaskTracker Test" <${process.env.SMTP_USER}>`,
    to: toEmail,
    subject: 'Test Email from TaskTracker',
    text: 'This is a test email from TaskTracker backend.',
    html: '<h1>Test Email</h1><p>This is a test email from TaskTracker backend.</p>',
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log(`✅ Test email sent to ${toEmail}`);
    return { success: true, mode: 'smtp' };
  } catch (error) {
    console.error('❌ Failed to send test email:', error);
    return { success: false, error: error.message, mode: 'failed' };
  }
};

// Fallback for invitation (console log)
export const sendInvitationFallback = async (email, token, companyName, inviterName, userId) => {
  const invitationUrl = `https://tasktrackerjaydeep.netlify.app/accept-invitation?token=${token}`;
  
  console.log('\n📧 ====== INVITATION EMAIL FALLBACK ======');
  console.log(`To: ${email}`);
  console.log(`From: ${inviterName}`);
  console.log(`Company: ${companyName}`);
  console.log(`User ID: ${userId}`);
  console.log(`Invitation Link: ${invitationUrl}`);
  console.log('=========================================\n');
  
  return { success: true, mode: 'console' };
};

// Verify email configuration
export const verifyEmailConfig = () => {
  return isEmailConfigured();
};

// Get email service status
export const getEmailServiceStatus = () => {
  const configured = isEmailConfigured();
  return {
    configured,
    service: configured ? 'Gmail SMTP' : 'Not configured',
    user: configured ? process.env.SMTP_USER?.replace(/./g, '*') : null,
    instructions: !configured ? 'Set SMTP_USER and SMTP_PASS in .env file' : null,
  };
};
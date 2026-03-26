import nodemailer from 'nodemailer';
import dotenv from 'dotenv';

dotenv.config();

// Create email transporter
const createTransporter = () => {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.log('📧 Email service not configured. Using console mode.');
    return null;
  }

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  return transporter;
};

// Verify email configuration
export const verifyEmailConfig = () => {
  const configured = process.env.SMTP_USER && process.env.SMTP_PASS;
  console.log(`📧 Email configuration check: ${configured ? 'Configured' : 'Not configured'}`);
  return configured;
};

// Send password reset email
export const sendPasswordResetEmail = async (toEmail, resetUrl, userName, companyName) => {
  const transporter = createTransporter();
  
  if (!transporter) {
    // Development mode - log to console
    console.log('\n📧 ====== PASSWORD RESET LINK (DEVELOPMENT MODE) ======');
    console.log(`To: ${toEmail}`);
    console.log(`Company: ${companyName}`);
    console.log(`User: ${userName}`);
    console.log(`Reset Link: ${resetUrl}`);
    console.log('\n📝 HOW TO USE:');
    console.log('1. Copy the link above');
    console.log('2. Paste in your browser');
    console.log('3. Set your new password');
    console.log('===========================================================\n');
    
    return { success: true, mode: 'console', resetUrl };
  }

  const mailOptions = {
    from: `"${companyName} Support" <${process.env.SMTP_USER}>`,
    to: toEmail,
    subject: `Password Reset - ${companyName}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background: #007bff; color: white; padding: 20px; text-align: center; border-radius: 5px 5px 0 0; }
          .content { background: #f9f9f9; padding: 30px; border-radius: 0 0 5px 5px; }
          .button { display: inline-block; background: #007bff; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; margin: 20px 0; }
          .footer { margin-top: 20px; padding-top: 20px; border-top: 1px solid #ddd; font-size: 12px; color: #666; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>Password Reset Request</h1>
            <p>${companyName}</p> 
          </div> 
          <div class="content">
            <p>Hello <strong>${userName}</strong>,</p>
            <p>You requested to reset your password for your ${companyName} account.</p>
            <p>Click the button below to reset your password:</p>
            <a href="${resetUrl}" class="button">Reset Password</a>
         
            <p><strong>Important:</strong> This link will expire in 1 hour.</p>
            <p>If you didn't request this password reset, please ignore this email.</p>
            <div class="footer">
              <p>This is an automated message. Please do not reply to this email.</p>
              <p>© ${new Date().getFullYear()} ${companyName}</p>
            </div>
          </div>
        </div>
      </body>
      </html>
    `,
    text: `Password Reset Request - ${companyName}

Hello ${userName},

You requested to reset your password for your ${companyName} account.

Reset your password here: ${resetUrl}

This link will expire in 1 hour.

If you didn't request this password reset, please ignore this email.

Best regards,
${companyName} Support Team`
  };

  try {
    // Verify transporter
    await transporter.verify();
    console.log('📧 Email server connection verified');
    
    // Send email
    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ Password reset email sent to ${toEmail}: ${info.messageId}`);
    
    return { success: true, messageId: info.messageId, mode: 'smtp' };
  } catch (error) {
    console.error('❌ Failed to send email:', error.message);
    
    // Fallback to console
    console.log('\n📧 EMAIL FAILED - FALLBACK TO CONSOLE:');
    console.log(`Reset Link: ${resetUrl}`);
    
    return { success: true, mode: 'console-fallback', resetUrl };
  }
};
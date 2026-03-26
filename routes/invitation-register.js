// backend/routes/invitation-register.js - Add GET route for verification
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jwt-simple';
import mysql from 'mysql2/promise';
import multer from 'multer';
import path from 'path';
import fs from 'fs';

const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET || 'your-jwt-secret-key-change-in-production';

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = 'uploads/documents';
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const fileExtension = path.extname(file.originalname);
    const filename = `register_${timestamp}${fileExtension}`;
    cb(null, filename);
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
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: fileFilter
});

// Verify invitation token function
const verifyInvitationToken = (token) => {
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


router.get('/register', async (req, res) => {
  try {
    const { token } = req.query;
    
    console.log('🔍 GET request for invitation registration:', token);

    if (!token) {
      return res.status(400).json({ 
        success: false,
        error: 'Invitation token is required' 
      });
    }

    // Verify invitation token
    let decodedToken;
    try {
      decodedToken = verifyInvitationToken(token);
      console.log('✅ Token verified:', decodedToken);
    } catch (error) {
      console.error('❌ Token verification failed:', error);
      return res.status(400).json({ error: error.message });
    }

    const { email, companyId, invitedBy, userId } = decodedToken;

    // Get company details from main database
    console.log('🔍 Looking up company:', companyId);
    const mainPool = mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      database: 'task_master'
    });

    const [companies] = await mainPool.execute(
      'SELECT CompanyID, CompanyName, DatabaseName FROM company_details WHERE CompanyID = ?',
      [companyId]
    );
    
    await mainPool.end();

    if (companies.length === 0) {
      return res.status(400).json({ error: 'Company not found' });
    }

    const company = companies[0];
    
    // Return invitation data for frontend
    res.json({
      success: true,
      invitation: {
        email,
        userId,
        companyId,
        companyName: company.CompanyName,
        databaseName: company.DatabaseName,
        invitedBy,
        token: token
      },
      message: 'Invitation is valid. Please proceed with registration.'
    });

  } catch (error) {
    console.error('❌ Error processing invitation GET request:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to process invitation: ' + error.message
    });
  }
});

// backend/routes/invitation-register.js - Update the POST route
router.post('/register', async (req, res) => {
  let companyPool;
  try {
    const { token, name, mobile, password, pan_card_number, aadhar_card_number } = req.body;

    console.log('👤 Registration with invitation:', { token, name, mobile });

    if (!token) {
      return res.status(400).json({ error: 'Invitation token is required' });
    }

    // Verify invitation token
    let decodedToken;
    try {
      decodedToken = verifyInvitationToken(token);
      console.log('✅ Token verified:', decodedToken);
    } catch (error) {
      console.error('❌ Token verification failed:', error);
      return res.status(400).json({ error: error.message });
    }

    const { email, companyId, invitedBy, userId } = decodedToken;

    // Validate required fields
    if (!name || !mobile || !password) {
      return res.status(400).json({ 
        error: 'Name, mobile, and password are required' 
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

    // Get company database name from main database
    console.log('🔍 Looking up company:', companyId);
    const mainPool = mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      database: 'task_master'
    });

    const [companies] = await mainPool.execute(
      'SELECT CompanyID, CompanyName, DatabaseName FROM company_details WHERE CompanyID = ?',
      [companyId]
    );
    
    await mainPool.end();

    if (companies.length === 0) {
      return res.status(400).json({ error: 'Company not found' });
    }

    const company = companies[0];
    console.log('✅ Company found:', company.DatabaseName);

    // Create connection to the specific company database
    companyPool = mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      database: company.DatabaseName,
      connectionLimit: 5
    });

    // Check if user already exists with this email or userId
    const [existingUsers] = await companyPool.execute(
      'SELECT id FROM users WHERE email = ? OR user_id = ?',
      [email, userId]
    );

    if (existingUsers.length > 0) {
      return res.status(400).json({ error: 'User with this email or User ID already exists in this company' });
    }

    console.log('✅ Using provided User ID from invitation:', userId);

    // Hash password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Create user with invitation data
    const [result] = await companyPool.execute(
      `INSERT INTO users 
       (name, email, mobile, user_id, password, role, status, invited_by, createdAt) 
       VALUES (?, ?, ?, ?, ?, 'user', 'active', ?, NOW())`,
      [
        name, email, mobile, userId, hashedPassword, invitedBy
      ]
    );

    console.log('✅ User created with ID:', result.insertId, 'and User ID:', userId);

    // Generate JWT token for authentication
    const authToken = jwt.encode(
      { 
        userId: result.insertId, 
        userCustomId: userId,
        email: email, 
        role: 'user',
        name: name,
        exp: Math.floor(Date.now() / 1000) + (24 * 60 * 60) // 24 hours
      },
      JWT_SECRET
    );

    // Get the created user
    const [users] = await companyPool.execute(
      `SELECT id, user_id, name, email, mobile, role, status, permissions, createdAt 
       FROM users WHERE id = ?`,
      [result.insertId]
    );

    const user = users[0];

    // Set default permissions
    const userPermissions = {
      canAccessTasks: true,
      canAccessMIS: true,
      canAccessLeave: true,
      canSubmitReports: true,
      canViewDashboard: true
    };

    console.log('✅ User registered via invitation:', {
      id: user.id,
      userId: user.user_id,
      email: user.email,
      invitedBy: invitedBy,
      company: companyId,
      database: company.DatabaseName
    });

    // Update invitation status in database if table exists
    try {
      await companyPool.execute(
        'UPDATE invitations SET status = "accepted", accepted_at = NOW() WHERE token = ?',
        [token]
      );
      console.log('✅ Invitation status updated to accepted');
    } catch (inviteError) {
      console.log('⚠️ Could not update invitation status (table might not exist)');
    }

    res.status(201).json({
      message: 'User registered successfully via invitation',
      user: {
        id: user.id,
        userId: user.user_id,
        name: user.name,
        email: user.email,
        mobile: user.mobile,
        role: user.role,
        status: user.status,
        permissions: userPermissions,
        createdAt: user.createdAt
      },
      token: authToken,
      company: {
        id: company.CompanyID,
        name: company.CompanyName,
        databaseName: company.DatabaseName
      }
    });

  } catch (error) {
    console.error('❌ Error registering user via invitation:', error);
    
    res.status(500).json({ 
      error: 'Failed to register user: ' + error.message,
      details: error.stack
    });
  } finally {
    if (companyPool) {
      await companyPool.end();
    }
  }
});

router.post('/register', upload.fields([
  { name: 'profile_photo', maxCount: 1 },
  { name: 'pan_card', maxCount: 1 },
  { name: 'aadhar_card', maxCount: 1 }
]), async (req, res) => {
  let companyPool;
  try {
    const { token, name, mobile, password, pan_card_number, aadhar_card_number } = req.body;
    const files = req.files;

    console.log('👤 Registration with invitation:', { token, name, mobile });

    if (!token) {
      return res.status(400).json({ error: 'Invitation token is required' });
    }

    // Verify invitation token
    let decodedToken;
    try {
      decodedToken = verifyInvitationToken(token);
      console.log('✅ Token verified:', decodedToken);
    } catch (error) {
      console.error('❌ Token verification failed:', error);
      return res.status(400).json({ error: error.message });
    }

    const { email, companyId, invitedBy, userId } = decodedToken;

    // Validate required fields
    if (!name || !mobile || !password) {
      return res.status(400).json({ 
        error: 'Name, mobile, and password are required' 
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

    // Get company database name from main database
    console.log('🔍 Looking up company:', companyId);
    const mainPool = mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      database: 'task_master'
    });

    const [companies] = await mainPool.execute(
      'SELECT CompanyID, CompanyName, DatabaseName FROM company_details WHERE CompanyID = ?',
      [companyId]
    );
    
    await mainPool.end();

    if (companies.length === 0) {
      return res.status(400).json({ error: 'Company not found' });
    }

    const company = companies[0];
    console.log('✅ Company found:', company.DatabaseName);

    // Create connection to the specific company database
    companyPool = mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      database: company.DatabaseName,
      connectionLimit: 5
    });

    // Check if user already exists with this email or userId
    const [existingUsers] = await companyPool.execute(
      'SELECT id FROM users WHERE email = ? OR user_id = ?',
      [email, userId]
    );

    if (existingUsers.length > 0) {
      return res.status(400).json({ error: 'User with this email or User ID already exists in this company' });
    }

    console.log('✅ Using provided User ID from invitation:', userId);

    // Hash password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Prepare document URLs
    let profile_photo_url = null;
    let pan_card_url = null;
    let aadhar_card_url = null;

    // Handle uploaded files
    if (files) {
      if (files.profile_photo) {
        profile_photo_url = `/uploads/documents/${files.profile_photo[0].filename}`;
      }
      if (files.pan_card) {
        pan_card_url = `/uploads/documents/${files.pan_card[0].filename}`;
      }
      if (files.aadhar_card) {
        aadhar_card_url = `/uploads/documents/${files.aadhar_card[0].filename}`;
      }
    }

    // Create user with invitation data
    const [result] = await companyPool.execute(
      `INSERT INTO users 
       (name, email, mobile, user_id, password, role, status,
        profile_photo_url, pan_card_url, aadhar_card_url, 
        pan_card_number, aadhar_card_number, invited_by, createdAt) 
       VALUES (?, ?, ?, ?, ?, 'user', 'active', ?, ?, ?, ?, ?, ?, NOW())`,
      [
        name, email, mobile, userId, hashedPassword,
        profile_photo_url, pan_card_url, aadhar_card_url,
        pan_card_number || null, aadhar_card_number || null, invitedBy
      ]
    );

    console.log('✅ User created with ID:', result.insertId, 'and User ID:', userId);

    // Generate JWT token for authentication
    const authToken = jwt.encode(
      { 
        userId: result.insertId, 
        userCustomId: userId,
        email: email, 
        role: 'user',
        name: name,
        exp: Math.floor(Date.now() / 1000) + (24 * 60 * 60) // 24 hours
      },
      JWT_SECRET
    );

    // Get the created user
    const [users] = await companyPool.execute(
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

    console.log('✅ User registered via invitation:', {
      id: user.id,
      userId: user.user_id,
      email: user.email,
      invitedBy: invitedBy,
      company: companyId,
      database: company.DatabaseName
    });

    // Update invitation status in database if table exists
    try {
      await companyPool.execute(
        'UPDATE invitations SET status = "accepted", accepted_at = NOW() WHERE token = ?',
        [token]
      );
      console.log('✅ Invitation status updated to accepted');
    } catch (inviteError) {
      console.log('⚠️ Could not update invitation status (table might not exist)');
    }

    res.status(201).json({
      message: 'User registered successfully via invitation',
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
      token: authToken,
      company: {
        id: company.CompanyID,
        name: company.CompanyName,
        databaseName: company.DatabaseName
      }
    });

  } catch (error) {
    console.error('❌ Error registering user via invitation:', error);
    
    // Delete uploaded files if registration failed
    if (req.files) {
      Object.values(req.files).forEach(fileArray => {
        fileArray.forEach(file => {
          const filePath = `uploads/documents/${file.filename}`;
          if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
          }
        });
      });
    }
    
    res.status(500).json({ 
      error: 'Failed to register user: ' + error.message,
      details: error.stack
    });
  } finally {
    if (companyPool) {
      await companyPool.end();
    }
  }
});

export default router;

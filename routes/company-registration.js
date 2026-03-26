// routes/company-registration.js - CORRECTED VERSION
import express from 'express';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { body, validationResult } from 'express-validator';

const router = express.Router();

const JWT_SECRET = 'your-jwt-secret-key-change-in-production';

// Database configuration (without specific database initially) 
const baseDbConfig = {
  host: 'localhost',
  user: 'root',
  password: '123',
};

const mainDbConfig = {
  ...baseDbConfig,
  database: 'task_master'
};

// Initialize connection
let connection;

const initializeDatabase = async () => {
  let sysConnection;
  try {
    // First, create system connection without specific database
    sysConnection = await mysql.createConnection(baseDbConfig);
    console.log('✅ Base database connection established');

    // Create task_master database if it doesn't exist
    await sysConnection.execute(`CREATE DATABASE IF NOT EXISTS \`task_master\``);
    console.log('✅ Task Master database ensured');

    // Close system connection
    await sysConnection.end();

    // Now connect to the task_master database
    connection = await mysql.createConnection(mainDbConfig);
    console.log('✅ Task Master database connection established');

    // Create company_details table with all required fields
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS company_details (
        CompanyID VARCHAR(50) PRIMARY KEY,
        CompanyName VARCHAR(255) NOT NULL UNIQUE,
        PasswordHash VARCHAR(255) NOT NULL,
        DatabaseName VARCHAR(100) UNIQUE NOT NULL,
        CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        Status ENUM('active', 'inactive') DEFAULT 'active', 
        INDEX idx_company_name (CompanyName),
        INDEX idx_database_name (DatabaseName),
        INDEX idx_status (Status)
      )
    `);

    console.log('✅ Company details table ready with all required fields');

    // Create additional system tables if needed
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS system_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        level ENUM('info', 'warn', 'error') DEFAULT 'info',
        message TEXT NOT NULL,
        module VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_level (level),
        INDEX idx_created_at (created_at)
      )
    `);

    console.log('✅ System logs table ready');

  } catch (error) {
    console.error('❌ Database initialization failed:', error.message);
    // Retry connection after 5 seconds
    setTimeout(initializeDatabase, 5000);
  }
};

// Initialize database on startup
initializeDatabase();

// Validation rules for company registration
const validateCompanyRegistration = [
  body('companyId')
    .notEmpty().withMessage('Company ID is required')
    .isLength({ min: 3, max: 50 }).withMessage('Company ID must be between 3 and 50 characters')
    .matches(/^[A-Za-z0-9_]+$/).withMessage('Company ID can only contain letters, numbers, and underscores')
    .trim(),

  body('companyName')
    .notEmpty().withMessage('Company name is required')
    .isLength({ min: 2, max: 255 }).withMessage('Company name must be between 2 and 255 characters')
    .trim(),

  body('password')
    .isLength({ min: 6 }).withMessage('Password must be at least 6 characters long')
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/).withMessage('Password must contain at least one lowercase letter, one uppercase letter, and one number')
];

// Function to create company-specific database and tables
const createCompanyDatabase = async (databaseName, companyData) => {
  let companyDbConnection;
  try {
    console.log(`🔄 Creating company database: ${databaseName}`);

    // Create connection without specific database
    companyDbConnection = await mysql.createConnection(baseDbConfig);

    // Create database
    await companyDbConnection.execute(`CREATE DATABASE IF NOT EXISTS \`${databaseName}\``);
    console.log(`✅ Database created: ${databaseName}`);

    // Close connection
    await companyDbConnection.end();

    // Create connection to the new database
    companyDbConnection = await mysql.createConnection({
      ...baseDbConfig,
      database: databaseName
    });

    await connection.execute(`
  CREATE TABLE IF NOT EXISTS user_activity_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    user_name VARCHAR(255) NOT NULL,
    login_time DATETIME NOT NULL,
    logout_time DATETIME NULL,
    login_purpose VARCHAR(100) DEFAULT 'regular_login',
    logout_purpose VARCHAR(100) DEFAULT 'regular_logout',
    device_info VARCHAR(500),
    ip_address VARCHAR(50),
    status ENUM('logged_in', 'logged_out', 'timeout') DEFAULT 'logged_in',
    session_duration INT DEFAULT NULL COMMENT 'Duration in seconds',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    INDEX idx_user_id (user_id),
    INDEX idx_login_time (login_time),
    INDEX idx_status (status),
    INDEX idx_user_login (user_id, login_time),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )
`);

    // user_activity_details table for detailed activity tracking
    await connection.execute(`
  CREATE TABLE IF NOT EXISTS user_activity_details (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    user_name VARCHAR(255) NOT NULL,
    activity_type VARCHAR(100) NOT NULL COMMENT 'e.g., task_view, mis_submit, leave_apply, etc.',
    purpose VARCHAR(255) NOT NULL,
    description TEXT,
    metadata JSON,
    activity_time DATETIME NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    INDEX idx_user_id (user_id),
    INDEX idx_activity_time (activity_time),
    INDEX idx_activity_type (activity_type),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )
`);

    // In back/utils/databaseInitializer.js - Update the tasks table creation
    await companyDbConnection.execute(`
  CREATE TABLE IF NOT EXISTS tasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    party_name VARCHAR(255),  -- NEW COLUMN
    assignedTo VARCHAR(50) NOT NULL,
    assignedBy VARCHAR(50) NOT NULL,
    assignedByName VARCHAR(100) NOT NULL,
    priority ENUM('low', 'medium', 'high') DEFAULT 'medium',
    status ENUM('pending', 'in-progress', 'completed') DEFAULT 'pending',
    dueDate DATE,
    is_recurring BOOLEAN DEFAULT FALSE,
    frequency ENUM('one_time', 'minutely', 'hourly', 'daily', 'weekly', 'monthly', 'half_year', 'yearly') DEFAULT 'one_time',
    parent_task_id INT,
    next_occurrence DATE,
    createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    completedAt TIMESTAMP NULL,
    
    INDEX idx_assigned_to (assignedTo),
    INDEX idx_status (status),
    INDEX idx_due_date (dueDate),
    INDEX idx_recurring (is_recurring),
    INDEX idx_party_name (party_name)  -- NEW INDEX
  )
`);
    console.log('✅ Tasks table created/updated with party_name');

    // Create users table with enhanced fields
    await companyDbConnection.execute(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(100) UNIQUE NOT NULL,
        mobile VARCHAR(15) NOT NULL,
        password VARCHAR(255) NOT NULL,
        role ENUM('admin', 'user') DEFAULT 'user',
        status ENUM('active', 'inactive') DEFAULT 'active',
        permissions JSON,
        
        -- Document storage fields
        profile_photo_url VARCHAR(500),
        pan_card_url VARCHAR(500),
        aadhar_card_url VARCHAR(500),
        pan_card_number VARCHAR(20),
        aadhar_card_number VARCHAR(20),
        invited_by INT,
        documents_updated_at TIMESTAMP NULL,
        
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        
        INDEX idx_user_id (user_id),
        INDEX idx_email (email),
        INDEX idx_status (status)
      )
    `);

    // Create tasks table
    await companyDbConnection.execute(`
      CREATE TABLE IF NOT EXISTS tasks (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        assignedTo VARCHAR(50) NOT NULL,
        assignedBy VARCHAR(50) NOT NULL,
        assignedByName VARCHAR(100) NOT NULL,
        priority ENUM('low', 'medium', 'high') DEFAULT 'medium',
        status ENUM('pending', 'in-progress', 'completed') DEFAULT 'pending',
        dueDate DATE,
        is_recurring BOOLEAN DEFAULT FALSE,
        frequency ENUM('one_time', 'minutely', 'hourly', 'daily', 'weekly', 'monthly', 'half_year', 'yearly') DEFAULT 'one_time',        parent_task_id INT,
        next_occurrence DATE,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        completedAt TIMESTAMP NULL,
        
        INDEX idx_assigned_to (assignedTo),
        INDEX idx_status (status),
        INDEX idx_due_date (dueDate),
        INDEX idx_recurring (is_recurring)
      )
    `);

    // Create mis_entries table
    await companyDbConnection.execute(`
      CREATE TABLE IF NOT EXISTS mis_entries (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(50) NOT NULL,
        userName VARCHAR(100) NOT NULL,
        date DATE NOT NULL,
        services TEXT,
        description TEXT,
        achievements TEXT,
        challenges TEXT,
        hoursWorked DECIMAL(5,2) DEFAULT 0,
        clientNames JSON,
        serviceTypes JSON,
        workDescriptions JSON,
        durations JSON,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_user_id (userId),
        INDEX idx_date (date)
      )
    `);

    // Create leave_entries table
    await companyDbConnection.execute(`
      CREATE TABLE IF NOT EXISTS leave_entries (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(50) NOT NULL,
        userName VARCHAR(100) NOT NULL,
        leaveType VARCHAR(50) NOT NULL,
        startDate DATE NOT NULL,
        endDate DATE NOT NULL,
        reason TEXT NOT NULL,
        leaveDays INT NOT NULL,
        status ENUM('pending', 'approved', 'rejected') DEFAULT 'pending',
        approvedBy VARCHAR(100),
        approvedAt TIMESTAMP NULL,
        comments TEXT,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

        INDEX idx_user_id (userId),
        INDEX idx_status (status),
        INDEX idx_dates (startDate, endDate)
      )
    `);

    // Create task_reassignment_history table
    await companyDbConnection.execute(`
      CREATE TABLE IF NOT EXISTS task_reassignment_history (
        id INT AUTO_INCREMENT PRIMARY KEY,
        task_id INT NOT NULL,
        old_assignee INT NOT NULL,
        old_assignee_name VARCHAR(255) NOT NULL,
        new_assignee INT NOT NULL,
        new_assignee_name VARCHAR(255) NOT NULL,
        reassigned_by INT NOT NULL,
        reason TEXT NOT NULL,
        reassigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_task_id (task_id),
        INDEX idx_old_assignee (old_assignee),
        INDEX idx_new_assignee (new_assignee),
        INDEX idx_reassigned_at (reassigned_at)
      )
    `);

    // Create invitations table
    await companyDbConnection.execute(`
      CREATE TABLE IF NOT EXISTS invitations (
        id INT AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(100) NOT NULL,
        user_id VARCHAR(50) NOT NULL,
        token VARCHAR(500) NOT NULL,
        invited_by INT NOT NULL,
        status ENUM('pending', 'accepted', 'expired') DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMP NULL,
        
        INDEX idx_email (email),
        INDEX idx_token (token(255)),
        INDEX idx_status (status)
      )
    `);

    // Create default admin user for the company
    const hashedPassword = await bcrypt.hash(companyData.password, 10);
    const adminUserId = 'ADMIN001';

    await companyDbConnection.execute(`
      INSERT INTO users (user_id, name, email, mobile, password, role, status) 
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [
      adminUserId,
      'System Administrator',
      `admin@${companyData.companyName.toLowerCase().replace(/\s+/g, '')}.com`,
      '0000000000',
      hashedPassword,
      'admin',
      'active'
    ]);

    console.log(`✅ Default admin user created: ${adminUserId}`);

    // Log the company creation in system logs
    if (connection) {
      await connection.execute(
        'INSERT INTO system_logs (level, message, module) VALUES (?, ?, ?)',
        ['info', `Company registered: ${companyData.companyName} (${databaseName})`, 'company-registration']
      );
    }

    return true;
  } catch (error) {
    console.error(`❌ Error creating company database:`, error);

    // Log error in system logs
    if (connection) {
      await connection.execute(
        'INSERT INTO system_logs (level, message, module) VALUES (?, ?, ?)',
        ['error', `Failed to create company database ${databaseName}: ${error.message}`, 'company-registration']
      );
    }

    throw error;
  } finally {
    if (companyDbConnection) {
      await companyDbConnection.end();
    }
  }
};

// Middleware to ensure database connection
const ensureConnection = async (req, res, next) => {
  if (!connection) {
    try {
      await initializeDatabase();
    } catch (error) {
      return res.status(500).json({
        success: false,
        error: 'Database connection unavailable. Please try again later.'
      });
    }
  }
  next();
};

// Company Registration Endpoint
router.post('/register', ensureConnection, validateCompanyRegistration, async (req, res) => {
  let companyDbConnection;
  try {
    // Check validation errors
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        errors: errors.array()
      });
    }

    const { companyId, companyName, password } = req.body;

    // Ensure connection is established
    if (!connection) {
      return res.status(500).json({
        success: false,
        error: 'Database connection not available. Please try again.'
      });
    }

    // Check if company ID already exists
    const [existingCompany] = await connection.execute(
      'SELECT CompanyID FROM company_details WHERE CompanyID = ?',
      [companyId.toUpperCase()]
    );

    if (existingCompany.length > 0) {
      return res.status(409).json({
        success: false,
        error: 'Company ID already exists'
      });
    }

    // Check if company name already exists
    const [existingCompanyName] = await connection.execute(
      'SELECT CompanyID FROM company_details WHERE CompanyName = ?',
      [companyName]
    );

    if (existingCompanyName.length > 0) {
      return res.status(409).json({
        success: false,
        error: 'Company name already exists'
      });
    }

    // Generate database name
    const databaseName = `${companyId.toLowerCase()}_task_db`;

    // Check if database name already exists
    const [existingDb] = await connection.execute(
      'SELECT CompanyID FROM company_details WHERE DatabaseName = ?',
      [databaseName]
    );

    if (existingDb.length > 0) {
      return res.status(409).json({
        success: false,
        error: 'Database name already exists. Please choose a different Company ID.'
      });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Save company details to task_master.company_details
    await connection.execute(
      `INSERT INTO company_details (CompanyID, CompanyName, PasswordHash, DatabaseName) VALUES (?, ?, ?, ?)`,
      [companyId.toUpperCase(), companyName, hashedPassword, databaseName]
    );

    console.log(`✅ Company registered in main database: ${companyId}`);

    // Create company-specific database
    try {
      await createCompanyDatabase(databaseName, {
        companyId: companyId.toUpperCase(),
        companyName,
        password
      });

      console.log(`✅ Company setup completed: ${companyName}`);

      res.status(201).json({
        success: true,
        message: 'Company registered successfully!',
        data: {
          CompanyID: companyId.toUpperCase(),
          CompanyName: companyName,
          DatabaseName: databaseName,
          CreatedAt: new Date().toISOString(),
          Status: 'active'
        },
        adminUser: {
          userId: 'ADMIN001',
          email: `admin@${companyName.toLowerCase().replace(/\s+/g, '')}.com`,
          password: password // Only for development
        }
      });

    } catch (dbError) {
      // If database creation fails, delete the company record
      await connection.execute('DELETE FROM company_details WHERE CompanyID = ?', [companyId.toUpperCase()]);

      console.error('❌ Database creation failed, rolled back company registration:', dbError);

      throw new Error('Failed to create company database: ' + dbError.message);
    }

  } catch (error) {
    console.error('Company registration error:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to register company. Please try again.'
    });
  } finally {
    if (companyDbConnection) {
      await companyDbConnection.end();
    }
  }
});

// Company Login Endpoint
router.post('/login', ensureConnection, [
  body('companyId').notEmpty().withMessage('Company ID is required'),
  body('password').notEmpty().withMessage('Password is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        errors: errors.array()
      });
    }

    const { companyId, password } = req.body;

    // Ensure connection is established
    if (!connection) {
      return res.status(500).json({
        success: false,
        error: 'Database connection not available'
      });
    }

    // Find company in task_master.company_details
    const [companies] = await connection.execute(
      `SELECT * FROM company_details WHERE CompanyID = ? AND Status = 'active'`,
      [companyId.toUpperCase()]
    );

    if (companies.length === 0) {
      return res.status(401).json({
        success: false,
        error: 'Invalid Company ID or company is inactive'
      });
    }

    const company = companies[0];

    // Verify password
    const isPasswordValid = await bcrypt.compare(password, company.PasswordHash);
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        error: 'Invalid password'
      });
    }

    // Generate JWT token
    const token = jwt.sign(
      {
        companyId: company.CompanyID,
        companyName: company.CompanyName,
        companyDatabase: company.DatabaseName
      },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    // Return company data and token
    const companyResponse = {
      CompanyID: company.CompanyID,
      CompanyName: company.CompanyName,
      DatabaseName: company.DatabaseName,
      CreatedAt: company.CreatedAt,
      Status: company.Status
    };

    res.json({
      success: true,
      message: 'Login successful',
      company: companyResponse,
      token,
      redirectUrl: `/auth?company=${company.DatabaseName}`
    });

  } catch (error) {
    console.error('Company login error:', error);
    res.status(500).json({
      success: false,
      error: 'Login failed. Please try again.'
    });
  }
});

// Database initialization endpoint (manual trigger)
router.post('/init-database', async (req, res) => {
  try {
    await initializeDatabase();

    res.json({
      success: true,
      message: 'Database initialized successfully',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: 'Database initialization failed: ' + error.message
    });
  }
});

// Test Database Connection
router.get('/test-db', async (req, res) => {
  let testConnection;
  try {
    testConnection = await mysql.createConnection(baseDbConfig);

    await testConnection.execute('SELECT 1 as test');

    // Check if task_master database exists
    const [databases] = await testConnection.execute(
      "SHOW DATABASES LIKE 'task_master'"
    );

    let tableExists = false;
    if (databases.length > 0) {
      // Connect to task_master to check table
      await testConnection.end();
      testConnection = await mysql.createConnection(mainDbConfig);

      const [tables] = await testConnection.execute(
        "SHOW TABLES LIKE 'company_details'"
      );
      tableExists = tables.length > 0;
    }

    res.json({
      success: true,
      message: 'Database connection successful',
      databaseExists: databases.length > 0,
      tableExists: tableExists,
      database: 'task_master'
    });

  } catch (error) {
    console.error('Database connection test failed:', error);
    res.status(500).json({
      success: false,
      error: 'Database connection failed',
      details: error.message
    });
  } finally {
    if (testConnection) {
      await testConnection.end();
    }
  }
});

// Get all companies (for admin purposes)
router.get('/', ensureConnection, async (req, res) => {
  try {
    const [companies] = await connection.execute(
      'SELECT CompanyID, CompanyName, DatabaseName, CreatedAt, Status FROM company_details ORDER BY CreatedAt DESC'
    );

    res.json({
      success: true,
      data: companies,
      count: companies.length
    });

  } catch (error) {
    console.error('Get companies error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch companies'
    });
  }
});

// Health check endpoint
router.get('/health', ensureConnection, async (req, res) => {
  try {
    await connection.execute('SELECT 1');

    // Get company count
    const [countResult] = await connection.execute(
      'SELECT COUNT(*) as companyCount FROM company_details WHERE Status = "active"'
    );

    res.json({
      status: 'healthy',
      database: mainDbConfig.database,
      companies: countResult[0].companyCount,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      status: 'unhealthy',
      error: error.message
    });
  }
});

export default router;
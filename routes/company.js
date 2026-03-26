// routes/company.js - CORRECTED VERSION
import express from 'express';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';
import { initializeDatabase } from '../utils/databaseInitializer.js';

const router = express.Router();

// Main database configuration
const baseDbConfig = {
  host: 'localhost',
  user: 'root',
  password: '123',
};

const mainDbConfig = {
  ...baseDbConfig,
  database: 'task_master'
};

let mainPool;

const initializeMainPool = async () => {
  try {
    // First, ensure database and tables exist
    await initializeDatabase();

    // Now create the connection pool
    mainPool = mysql.createPool({
      ...mainDbConfig,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0
    });

    // Test the connection
    const connection = await mainPool.getConnection();
    console.log('✅ Main database connected successfully for company management');
    connection.release();
  } catch (error) {
    console.error('❌ Main database connection failed:', error.message);
    // Retry after 5 seconds
    setTimeout(initializeMainPool, 5000);
  }
};

initializeMainPool();

// Helper function to create company database and tables
const createCompanyDatabase = async (companyId, companyName, password) => {
  const databaseName = `${companyId.toLowerCase()}_task_db`;

  console.log(`🔄 Creating company database: ${databaseName}`);

  let sysConnection;
  let companyConnection;

  try {
    // Create connection without specific database to create new database
    sysConnection = await mysql.createConnection(baseDbConfig);
    console.log('✅ System connection established');

    // Create database
    await sysConnection.execute(`CREATE DATABASE IF NOT EXISTS \`${databaseName}\``);
    console.log(`✅ Database created: ${databaseName}`);

    // Close system connection
    await sysConnection.end();

    // Create new connection to the specific company database
    companyConnection = await mysql.createConnection({
      ...baseDbConfig,
      database: databaseName
    });

    console.log(`✅ Connected to company database: ${databaseName}`);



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

    assignedTo VARCHAR(50) NOT NULL,
    assignedBy VARCHAR(50) NOT NULL,
    assignedByName VARCHAR(100) NOT NULL,

    priority ENUM('low', 'medium', 'high') DEFAULT 'medium',
    status ENUM('pending', 'in-progress', 'completed') DEFAULT 'pending',

    dueDate DATE,

    is_recurring TINYINT(1) DEFAULT 0,
    frequency ENUM(
      'one_time',
      'minutely',
      'hourly',
      'daily',
      'weekly',
      'monthly',
      'half_year',
      'quarterly',
      'yearly'
    ) DEFAULT 'one_time',

    parent_task_id INT,
    next_occurrence DATE,

    createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    completedAt TIMESTAMP NULL,

    party_name VARCHAR(255),

    created_by_user TINYINT(1) DEFAULT 0,
    generated_month VARCHAR(50),
    period VARCHAR(50),
    next_period VARCHAR(50),

    INDEX idx_assigned_to (assignedTo),
    INDEX idx_status (status),
    INDEX idx_due_date (dueDate),
    INDEX idx_recurring (is_recurring),
    INDEX idx_party_name (party_name),
    INDEX idx_generated_month (generated_month),
    INDEX idx_period (period),
    INDEX idx_next_period (next_period)
  )
`);

    console.log('✅ Tasks table created/updated with party_name');
    // Create users table with all required fields
    await companyConnection.execute(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        mobile VARCHAR(15),
        password VARCHAR(255) NOT NULL,
        role ENUM('admin', 'user') DEFAULT 'user',
        status ENUM('active', 'inactive') DEFAULT 'active',
        permissions JSON,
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
    console.log('✅ Users table created');


    // Create mis_entries table
    await companyConnection.execute(`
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
    console.log('✅ MIS entries table created');

    // Create task_reassignment_history table - CORRECTED
    await companyConnection.execute(`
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
    console.log('✅ Task reassignment history table created');


    await companyDbConnection.execute(`
    CREATE TABLE IF NOT EXISTS expenses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(50) NOT NULL,
  user_name VARCHAR(100) NOT NULL,
  expense_date DATE NOT NULL,
  category VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  amount DECIMAL(10, 2) NOT NULL,
  receipt_url VARCHAR(500),
  status ENUM('pending', 'paid', 'rejected') DEFAULT 'pending',
  reviewed_by VARCHAR(50),
  reviewed_at DATETIME,
  payment_date DATE,
  payment_reference VARCHAR(100),
  rejection_reason TEXT DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_user (user_id),
  INDEX idx_status (status),
  INDEX idx_date (expense_date),
  INDEX idx_category (category),
  INDEX idx_reviewed_by (reviewed_by),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
  `);
    console.log('✅ Expenses table created');

    // User expense balances table
    await companyDbConnection.execute(`
CREATE TABLE IF NOT EXISTS user_expense_balances (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(50) NOT NULL UNIQUE,
  user_name VARCHAR(100) NOT NULL,
  total_allocated DECIMAL(10, 2) DEFAULT 0,
  total_spent DECIMAL(10, 2) DEFAULT 0,
  total_reimbursed DECIMAL(10, 2) DEFAULT 0,
  current_balance DECIMAL(10, 2) DEFAULT 0,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_user (user_id),
  INDEX idx_balance (current_balance),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
)
  `);
    console.log('✅ User expense balances table created');

    // Expense allocations table (admin sends money to users)
    await companyDbConnection.execute(`
CREATE TABLE IF NOT EXISTS expense_allocations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(50) NOT NULL,
  user_name VARCHAR(100) NOT NULL,
  allocated_by VARCHAR(50) NOT NULL,
  allocated_by_name VARCHAR(100) NOT NULL,
  amount DECIMAL(10, 2) NOT NULL,
  allocation_date DATE NOT NULL,
  purpose VARCHAR(200),
  reference_number VARCHAR(100),
  payment_method VARCHAR(50) DEFAULT 'bank_transfer',
  status ENUM('pending', 'completed', 'cancelled') DEFAULT 'completed',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user (user_id),
  INDEX idx_date (allocation_date),
  INDEX idx_allocated_by (allocated_by),
  INDEX idx_status (status),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (allocated_by) REFERENCES users(id) ON DELETE CASCADE
)
  `);
    console.log('✅ Expense allocations table created');


    await companyDbConnection.execute(`
CREATE TABLE IF NOT EXISTS task_attachments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  task_id INT NOT NULL,
  user_id INT NOT NULL,
  user_name VARCHAR(255) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  file_size BIGINT NOT NULL,
  file_type VARCHAR(100) NOT NULL,
  file_path VARCHAR(500) NOT NULL,
  file_url VARCHAR(500) NOT NULL,
  description TEXT,
  uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  is_deleted TINYINT(1) DEFAULT 0,
  deleted_by INT,
  deleted_at TIMESTAMP NULL,
  
  INDEX idx_task_id (task_id),
  INDEX idx_user_id (user_id),
  INDEX idx_uploaded_at (uploaded_at),
  INDEX idx_is_deleted (is_deleted),
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
)
`);
    console.log('✅ Task attachments table created');

    // Expense reimbursements table (admin pays user expenses)
    await companyDbConnection.execute(`
CREATE TABLE IF NOT EXISTS expense_reimbursements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(50) NOT NULL,
  user_name VARCHAR(100) NOT NULL,
  expense_ids JSON,
  total_amount DECIMAL(10, 2) NOT NULL,
  reimbursed_by VARCHAR(50) NOT NULL,
  reimbursed_by_name VARCHAR(100) NOT NULL,
  reimbursement_date DATE NOT NULL,
  payment_method VARCHAR(50) DEFAULT 'bank_transfer',
  reference_number VARCHAR(100),
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user (user_id),
  INDEX idx_date (reimbursement_date),
  INDEX idx_reimbursed_by (reimbursed_by),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (reimbursed_by) REFERENCES users(id) ON DELETE CASCADE
)
  `);
    console.log('✅ Expense reimbursements table created');

    // Expense categories table
    await companyDbConnection.execute(`
CREATE TABLE IF NOT EXISTS expense_categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  category_name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_active (is_active)
);
  `);
    console.log('✅ Expense categories table created');

    // Create leave_entries table - CORRECTED
    await companyConnection.execute(`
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
    console.log('✅ Leave entries table created');

    // Create invitations table
    await companyConnection.execute(`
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
    console.log('✅ Invitations table created');

    // Insert default admin user for the company - CORRECTED column names
    const defaultAdminPassword = await bcrypt.hash(password, 10);
    await companyConnection.execute(
      `INSERT INTO users (user_id, name, email, mobile, password, role, status) 
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['ADMIN001', 'Company Admin', `admin@${companyId.toLowerCase()}.com`, '0000000000', defaultAdminPassword, 'admin', 'active']
    );
    console.log('✅ Default admin user created: ADMIN001');

    await companyConnection.end();
    console.log(`✅ Company setup completed for: ${databaseName}`);

    return databaseName;
  } catch (error) {
    // Close connections in case of error
    if (sysConnection) {
      await sysConnection.end().catch(console.error);
    }
    if (companyConnection) {
      await companyConnection.end().catch(console.error);
    }

    console.error('❌ Error creating company database:', error);
    throw new Error(`Failed to create company database: ${error.message}`);
  }
};

// Middleware to ensure database is ready
const ensureDatabaseReady = async (req, res, next) => {
  if (!mainPool) {
    try {
      console.log('🔄 Database not ready, initializing...');
      await initializeDatabase();
      await new Promise(resolve => setTimeout(resolve, 1000)); // Wait a bit
    } catch (error) {
      return res.status(500).json({
        error: 'Database initialization failed. Please try again.'
      });
    }
  }
  next();
};

// Test endpoint to check database connection
router.get('/test-db', ensureDatabaseReady, async (req, res) => {
  try {
    if (!mainPool) {
      return res.status(500).json({ error: 'Database pool not initialized' });
    }

    const [rows] = await mainPool.execute('SELECT 1 as test');

    // Check if company_details table exists
    const [tables] = await mainPool.execute("SHOW TABLES LIKE 'company_details'");

    res.json({
      message: 'Database connection successful',
      test: rows[0].test,
      database: mainDbConfig.database,
      companyTableExists: tables.length > 0
    });
  } catch (error) {
    console.error('Database test failed:', error);
    res.status(500).json({
      error: 'Database connection failed',
      details: error.message
    });
  }
});

// Initialize database endpoint (manual trigger)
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

// Company Registration - CORRECTED
router.post('/register', ensureDatabaseReady, async (req, res) => {
  console.log('📝 Company registration request received:', req.body);

  try {
    const { companyId, companyName, password } = req.body;

    // Validate input
    if (!companyId || !companyName || !password) {
      console.log('❌ Missing required fields');
      return res.status(400).json({ error: 'Company ID, name, and password are required' });
    }

    if (password.length < 6) {
      console.log('❌ Password too short');
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    if (companyId.length < 3) {
      console.log('❌ Company ID too short');
      return res.status(400).json({ error: 'Company ID must be at least 3 characters long' });
    }

    // Check if main pool is initialized
    if (!mainPool) {
      console.log('❌ Database pool not initialized');
      return res.status(500).json({ error: 'Database connection not available' });
    }

    // Check if company already exists
    console.log(`🔍 Checking if company exists: ${companyId}`);
    const [existingCompanies] = await mainPool.execute(
      'SELECT CompanyID FROM company_details WHERE CompanyID = ? OR CompanyName = ?',
      [companyId.toUpperCase(), companyName]
    );

    if (existingCompanies.length > 0) {
      console.log('❌ Company already exists');
      return res.status(400).json({ error: 'Company ID or name already exists' });
    }

    // Hash password
    console.log('🔐 Hashing password');
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Create company database and tables
    console.log('🏗️ Creating company database and tables');
    const databaseName = await createCompanyDatabase(companyId, companyName, password);

    // Store company details in main database
    console.log('💾 Storing company details in main database');
    await mainPool.execute(
      'INSERT INTO company_details (CompanyID, CompanyName, PasswordHash, DatabaseName) VALUES (?, ?, ?, ?)',
      [companyId.toUpperCase(), companyName, hashedPassword, databaseName]
    );

    console.log(`✅ Company registered successfully: ${companyName} (${databaseName})`);

    res.status(201).json({
      message: 'Company registered successfully',
      company: {
        id: companyId.toUpperCase(),
        name: companyName,
        databaseName: databaseName
      },
      adminUser: {
        userId: 'ADMIN001',
        password: password
      },
      note: 'Default admin user created: ADMIN001'
    });

  } catch (error) {
    console.error('❌ Error in company registration:', error);
    res.status(500).json({
      error: 'Failed to register company',
      details: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

// Company Login
router.post('/login', ensureDatabaseReady, async (req, res) => {
  try {
    const { companyId, password } = req.body;

    // Validate input
    if (!companyId || !password) {
      console.log('❌ Missing credentials');
      return res.status(400).json({ error: 'Company ID and password are required' });
    }

    // Check if main pool is initialized
    if (!mainPool) {
      console.log('❌ Database pool not initialized');
      return res.status(500).json({ error: 'Database connection not available' });
    }

    // Find company in main database
    console.log(`🔍 Searching for company: ${companyId}`);
    const [companies] = await mainPool.execute(
      'SELECT * FROM company_details WHERE CompanyID = ? AND Status = "active"',
      [companyId.toUpperCase()]
    );

    if (companies.length === 0) {
      console.log('❌ Company not found:', companyId);
      return res.status(401).json({ error: 'Invalid company ID or password' });
    }

    const company = companies[0];
    console.log(`✅ Company found: ${company.CompanyName}`);

    // Check password
    console.log('🔐 Verifying password');
    const isPasswordValid = await bcrypt.compare(password, company.PasswordHash);
    if (!isPasswordValid) {
      console.log('❌ Invalid password');
      return res.status(401).json({ error: 'Invalid company ID or password' });
    }

    // Generate company token
    const companyToken = Buffer.from(JSON.stringify({
      companyId: company.CompanyID,
      companyName: company.CompanyName,
      databaseName: company.DatabaseName,
      loginTime: new Date().toISOString()
    })).toString('base64');

    console.log(`✅ Company login successful: ${company.CompanyName}`);

    res.json({
      message: 'Company login successful',
      company: {
        id: company.CompanyID,
        name: company.CompanyName,
        databaseName: company.DatabaseName
      },
      token: companyToken
    });

  } catch (error) {
    console.error('❌ Error in company login:', error);
    res.status(500).json({
      error: 'Failed to login',
      details: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

// Get all companies (for testing)
router.get('/companies', ensureDatabaseReady, async (req, res) => {
  try {
    if (!mainPool) {
      return res.status(500).json({ error: 'Database pool not initialized' });
    }

    const [companies] = await mainPool.execute(
      'SELECT CompanyID, CompanyName, DatabaseName, CreatedAt, Status FROM company_details ORDER BY CreatedAt DESC'
    );
    res.json(companies);
  } catch (error) {
    console.error('Error fetching companies:', error);
    res.status(500).json({ error: 'Failed to fetch companies' });
  }
});

export default router;
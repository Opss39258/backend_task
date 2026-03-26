// backend/middleware/companyAuth.js - COMPLETE FIXED VERSION
import mysql from 'mysql2/promise';

// Store connection pools by database name to reuse them
const connectionPools = new Map();

// Function to get or create connection pool for a database
const getConnectionPool = (databaseName) => {
  if (connectionPools.has(databaseName)) {
    return connectionPools.get(databaseName);
  }

  const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'rajan@123',
    database: databaseName,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    acquireTimeout: 60000,
    timeout: 60000,
    reconnect: true
  });

  connectionPools.set(databaseName, pool);
  return pool;
};

// Middleware to switch database based on company - FIXED WITH BYPASS
const switchCompanyDatabase = async (req, res, next) => {
  
  // Bypass for standalone password reset routes
  if (req.path.startsWith('/api/standalone-password')) {
    return next();
  }
  
  // Also bypass for specific email status endpoint
  if (req.path === '/api/password-reset/email-status') {
    return next();
  }
  
  const companyDatabase = req.headers['x-company-database'];

  if (!companyDatabase) {
    // For document routes that might not have company header, try to get from user context
    if (req.user && req.user.companyDatabase) {
      req.companyDatabase = req.user.companyDatabase;
    } else {
      return res.status(400).json({ error: 'Company database not specified' });
    }
  } else {
    req.companyDatabase = companyDatabase;
  }

  try {
    // Get or create connection pool for the specific company database
    req.companyPool = getConnectionPool(req.companyDatabase);

    next();
  } catch (error) {
    console.error('❌ Database connection failed:', error.message);
    return res.status(500).json({ error: 'Database connection failed' });
  }
};

// Enhanced company access verification
const verifyCompanyAccess = async (req, res, next) => {
  const companyToken = req.headers['x-company-token'];
  const companyDatabase = req.headers['x-company-database'];

  // If we have a company token, verify it
  if (companyToken) {
    try {
      const companyData = JSON.parse(Buffer.from(companyToken, 'base64').toString());

      // Verify token expiration (24 hours)
      const loginTime = new Date(companyData.loginTime);
      const currentTime = new Date();
      const hoursDiff = (currentTime - loginTime) / (1000 * 60 * 60);

      if (hoursDiff > 24) {
        return res.status(401).json({ error: 'Company token expired' });
      }

      // Add company data to request object
      req.company = {
        companyId: companyData.companyId,
        companyName: companyData.companyName,
        databaseName: companyData.databaseName,
        loginTime: companyData.loginTime
      };

      return next();
    } catch (error) {
      console.error('❌ Invalid company token:', error);
      return res.status(403).json({ error: 'Invalid company token' });
    }
  }

  // If no company token but we have company database and user is authenticated
  if (companyDatabase && req.user) {
    try {

      // Fetch company details from main database
      const mainPool = mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      
        database: 'task_master'
      });

      const [companies] = await mainPool.execute(
        'SELECT CompanyID, CompanyName FROM company_details WHERE DatabaseName = ?',
        [companyDatabase]
      );

      await mainPool.end();

      if (companies.length > 0) {
        req.company = {
          companyId: companies[0].CompanyID,
          companyName: companies[0].CompanyName,
          databaseName: companyDatabase
        };

        return next();
      } else {
        console.error('❌ Company not found for database:', companyDatabase);
        return res.status(400).json({ error: 'Company not found' });
      }
    } catch (error) {
      console.error('❌ Error fetching company details:', error);
      return res.status(500).json({ error: 'Failed to verify company access' });
    }
  }

  // If we reach here and user is authenticated, allow proceeding but log warning
  if (req.user) {
    // We'll still proceed but the route will need to handle missing company data
    return next();
  }

  console.error('❌ Company access token required');
  return res.status(401).json({ error: 'Company access token required' });
};

// Function to close all connection pools (useful for graceful shutdown)
const closeAllConnectionPools = async () => {
  for (const [databaseName, pool] of connectionPools.entries()) {
    try {
      await pool.end();
    } catch (error) {
      console.error(`❌ Error closing pool for ${databaseName}:`, error);
    }
  }
  connectionPools.clear();
};

// Export functions as named exports
export { 
  switchCompanyDatabase, 
  verifyCompanyAccess, 
  closeAllConnectionPools 
};
// back/routes/simpleActivity.js - SIMPLIFIED VERSION
import express from 'express';
import mysql from 'mysql2/promise';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';

const router = express.Router();

// Apply middleware
router.use(switchCompanyDatabase);
router.use(authenticateToken);

// Create a function to ensure table exists
const ensureTableExists = async (pool) => {
  try {
    await pool.execute(`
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
        session_duration INT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    return true;
  } catch (error) {
    console.error('Failed to create table:', error);
    return false;
  }
};

// SIMPLE GET endpoint - just returns basic data
router.get('/simple-logs', async (req, res) => {
  try {
    const currentUser = req.user;
    
    // Only admin can view logs
    if (currentUser.role !== 'admin') {
      return res.status(403).json({ 
        success: false,
        error: 'Only administrators can view activity logs' 
      });
    }

    console.log('🔍 Simple logs requested by:', currentUser.name);
    
    // Ensure table exists
    await ensureTableExists(req.companyPool);
    
    // Get total count
    const [countResult] = await req.companyPool.execute(
      'SELECT COUNT(*) as total FROM user_activity_logs'
    );
    const total = countResult[0].total || 0;
    
    // Get logs (limit to 20 for simplicity)
    const [logs] = await req.companyPool.execute(`
      SELECT 
        id,
        user_id,
        user_name,
        login_time,
        logout_time,
        login_purpose,
        status,
        session_duration,
        device_info
      FROM user_activity_logs 
      ORDER BY login_time DESC 
      LIMIT 20
    `);
    
    console.log(`✅ Found ${logs.length} logs (total: ${total})`);
    
    res.json({
      success: true,
      logs: logs,
      total: total,
      message: total === 0 ? 'No activity logs found. Add test data first.' : 'Logs retrieved successfully',
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    console.error('❌ Error in simple-logs:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get activity logs',
      details: error.message,
      sqlMessage: error.sqlMessage
    });
  }
});

// Add test data endpoint
router.post('/add-simple-test-data', async (req, res) => {
  try {
    const currentUser = req.user;
    
    if (currentUser.role !== 'admin') {
      return res.status(403).json({ 
        success: false,
        error: 'Only administrators can add test data' 
      });
    }
    
    console.log('🔄 Adding simple test data...');
    
    // Ensure table exists
    await ensureTableExists(req.companyPool);
    
    // Get users from database
    const [users] = await req.companyPool.execute(
      'SELECT id, name FROM users WHERE status = "active" LIMIT 5'
    );
    
    if (users.length === 0) {
      return res.json({
        success: true,
        message: 'No active users found',
        added: 0
      });
    }
    
    let addedCount = 0;
    const purposes = ['regular_login', 'task_work', 'mis_submission'];
    const devices = ['Chrome on Windows', 'Firefox on Mac', 'Mobile Safari'];
    const statuses = ['logged_in', 'logged_out'];
    
    // Add 3 test records per user
    for (const user of users) {
      for (let i = 0; i < 3; i++) {
        const loginTime = new Date();
        loginTime.setDate(loginTime.getDate() - Math.floor(Math.random() * 7)); // Past 7 days
        
        const logoutTime = new Date(loginTime);
        logoutTime.setHours(logoutTime.getHours() + Math.floor(Math.random() * 8) + 1);
        
        const sessionDuration = Math.floor((logoutTime - loginTime) / 1000);
        const purpose = purposes[Math.floor(Math.random() * purposes.length)];
        const device = devices[Math.floor(Math.random() * devices.length)];
        const status = statuses[Math.floor(Math.random() * statuses.length)];
        const ip = `192.168.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
        
        try {
          await req.companyPool.execute(
            `INSERT INTO user_activity_logs (
              user_id, user_name, login_time, logout_time,
              login_purpose, device_info, ip_address, status, session_duration
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              user.id,
              user.name,
              loginTime,
              logoutTime,
              purpose,
              device,
              ip,
              status,
              sessionDuration
            ]
          );
          addedCount++;
        } catch (insertError) {
          console.warn('Failed to insert record:', insertError.message);
        }
      }
    }
    
    console.log(`✅ Added ${addedCount} test records`);
    
    res.json({
      success: true,
      message: `Added ${addedCount} test activity records`,
      added: addedCount,
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    console.error('❌ Error adding test data:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to add test data',
      details: error.message
    });
  }
});

export default router;
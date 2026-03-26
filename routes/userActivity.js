// back/routes/userActivity.js - FIXED VERSION
import express from 'express';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';

const router = express.Router();

// Apply middleware
router.use(switchCompanyDatabase);
router.use(authenticateToken);

// Helper function to ensure tables exist
const ensureTablesExist = async (pool) => {
  try {
    // Try a simple query to check if table exists
    await pool.execute('SELECT 1 FROM user_activity_logs LIMIT 1');
    return true;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      console.log('🔄 Creating missing user activity tables...');
      try {
        // Create user_activity_logs table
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
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            
            INDEX idx_user_id (user_id),
            INDEX idx_login_time (login_time),
            INDEX idx_status (status),
            INDEX idx_user_login (user_id, login_time)
          )
        `);
        
        console.log('✅ Created user_activity_logs table');
        
        // Create user_activity_details table
        await pool.execute(`
          CREATE TABLE IF NOT EXISTS user_activity_details (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            user_name VARCHAR(255) NOT NULL,
            activity_type VARCHAR(100) NOT NULL,
            purpose VARCHAR(255) NOT NULL,
            description TEXT,
            metadata JSON,
            activity_time DATETIME NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            
            INDEX idx_user_id (user_id),
            INDEX idx_activity_time (activity_time),
            INDEX idx_activity_type (activity_type)
          )
        `);
        
        console.log('✅ Created user_activity_details table');
        
        return true;
      } catch (createError) {
        console.error('❌ Failed to create tables:', createError.message);
        return false;
      }
    }
    console.error('❌ Error checking tables:', error.message);
    return false;
  }
};

// Get user activity logs (Admin only) - SIMPLIFIED VERSION
router.get('/activity-logs', async (req, res) => {
  try {
    const currentUser = req.user;
    
    // Only admin can view all activity logs
    if (currentUser.role !== 'admin') {
      return res.status(403).json({ 
        success: false,
        error: 'Only administrators can view activity logs' 
      });
    }

    console.log('🔍 User requesting activity logs:', {
      userId: currentUser.id,
      userName: currentUser.name,
      role: currentUser.role,
      company: req.companyDatabase
    });

    // Ensure tables exist
    const tablesReady = await ensureTablesExist(req.companyPool);
    if (!tablesReady) {
      return res.status(200).json({
        success: true,
        logs: [],
        activityDetails: [],
        pagination: {
          page: 1,
          limit: 50,
          total: 0,
          pages: 0
        },
        message: 'Activity tables are being initialized'
      });
    }

    const { 
      startDate, 
      endDate, 
      userId, 
      status, 
      purpose,
      period = 'today',
      page = 1, 
      limit = 50 
    } = req.query;

    const offset = (parseInt(page) - 1) * parseInt(limit);
    
    // Build query conditions based on period
    let dateCondition = '';
    let params = [];
    let countParams = [];

    if (period) {
      switch (period) {
        case 'today':
          dateCondition = 'DATE(login_time) = CURDATE()';
          break;
        case 'yesterday':
          dateCondition = 'DATE(login_time) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)';
          break;
        case 'week':
          dateCondition = 'login_time >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)';
          break;
        case 'month':
          dateCondition = 'login_time >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)';
          break;
        default:
          dateCondition = 'DATE(login_time) = CURDATE()';
      }
    }

    // Start with base query
    let baseQuery = `FROM user_activity_logs`;
    let conditions = [];
    
    if (dateCondition) {
      conditions.push(dateCondition);
    }
    
    if (startDate) {
      conditions.push(`DATE(login_time) >= ?`);
      params.push(startDate);
      countParams.push(startDate);
    }
    
    if (endDate) {
      conditions.push(`DATE(login_time) <= ?`);
      params.push(endDate);
      countParams.push(endDate);
    }
    
    if (userId) {
      conditions.push(`user_id = ?`);
      params.push(userId);
      countParams.push(userId);
    }
    
    if (status) {
      conditions.push(`status = ?`);
      params.push(status);
      countParams.push(status);
    }
    
    if (purpose) {
      conditions.push(`(login_purpose LIKE ? OR logout_purpose LIKE ?)`);
      params.push(`%${purpose}%`, `%${purpose}%`);
      countParams.push(`%${purpose}%`, `%${purpose}%`);
    }

    // Build WHERE clause
    let whereClause = '';
    if (conditions.length > 0) {
      whereClause = `WHERE ${conditions.join(' AND ')}`;
    }

    // Get total count
    const countQuery = `SELECT COUNT(*) as total ${baseQuery} ${whereClause}`;
    console.log('🔍 Count query:', countQuery);
    console.log('🔍 Count params:', countParams);

    const [countResult] = await req.companyPool.execute(countQuery, countParams);
    const total = countResult[0]?.total || 0;

    // Get logs data
    const query = `
      SELECT 
        id,
        user_id,
        user_name,
        login_time,
        logout_time,
        login_purpose,
        logout_purpose,
        device_info,
        ip_address,
        status,
        session_duration,
        created_at
      ${baseQuery} 
      ${whereClause}
      ORDER BY login_time DESC 
      LIMIT ? OFFSET ?
    `;

    params.push(parseInt(limit), parseInt(offset));
    
    console.log('🔍 Query:', query);
    console.log('🔍 Params:', params);

    const [logs] = await req.companyPool.execute(query, params);
    console.log(`✅ Found ${logs.length} activity logs`);

    // Get activity details for the same users (optional)
    let activityDetails = [];
    if (logs.length > 0) {
      try {
        const userIds = logs.map(log => log.user_id).filter((v, i, a) => a.indexOf(v) === i);
        if (userIds.length > 0) {
          const placeholders = userIds.map(() => '?').join(',');
          const [details] = await req.companyPool.execute(
            `SELECT * FROM user_activity_details 
             WHERE user_id IN (${placeholders}) 
             ORDER BY activity_time DESC 
             LIMIT 100`,
            userIds
          );
          activityDetails = details || [];
          console.log(`✅ Found ${activityDetails.length} activity details`);
        }
      } catch (detailsError) {
        console.warn('⚠️ Could not fetch activity details:', detailsError.message);
      }
    }

    res.json({
      success: true,
      logs: logs,
      activityDetails: activityDetails,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: total,
        pages: Math.ceil(total / parseInt(limit))
      },
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error fetching activity logs:', error);
    console.error('Error details:', {
      message: error.message,
      code: error.code,
      sqlMessage: error.sqlMessage,
      stack: error.stack
    });
    
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch activity logs',
      details: error.message,
      sqlMessage: error.sqlMessage,
      code: error.code
    });
  }
});

// Get activity summary
router.get('/activity-summary', async (req, res) => {
  try {
    const currentUser = req.user;
    
    if (currentUser.role !== 'admin') {
      return res.status(403).json({ 
        success: false,
        error: 'Only administrators can view activity summary' 
      });
    }

    // Ensure tables exist
    const tablesReady = await ensureTablesExist(req.companyPool);
    if (!tablesReady) {
      return res.status(200).json({
        success: true,
        summary: {
          active_users: 0,
          total_sessions: 0,
          total_duration_seconds: 0,
          avg_session_duration: 0,
          first_login: null,
          last_activity: null
        },
        userBreakdown: [],
        purposeBreakdown: [],
        hourlyActivity: [],
        period: 'today',
        message: 'Tables not initialized'
      });
    }

    const { period = 'today' } = req.query;
    
    // Simple date conditions
    let dateCondition = '';
    switch (period) {
      case 'today':
        dateCondition = 'DATE(login_time) = CURDATE()';
        break;
      case 'yesterday':
        dateCondition = 'DATE(login_time) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)';
        break;
      case 'week':
        dateCondition = 'login_time >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)';
        break;
      case 'month':
        dateCondition = 'login_time >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)';
        break;
      default:
        dateCondition = 'DATE(login_time) = CURDATE()';
    }

    // Get summary statistics
    const [summary] = await req.companyPool.execute(`
      SELECT 
        COUNT(DISTINCT user_id) as active_users,
        COUNT(*) as total_sessions,
        COALESCE(SUM(session_duration), 0) as total_duration_seconds,
        COALESCE(AVG(session_duration), 0) as avg_session_duration,
        MIN(login_time) as first_login,
        MAX(COALESCE(logout_time, login_time)) as last_activity
      FROM user_activity_logs 
      WHERE ${dateCondition}
    `);

    // Get user activity breakdown
    const [userBreakdown] = await req.companyPool.execute(`
      SELECT 
        u.id,
        u.name,
        u.role,
        COUNT(l.id) as session_count,
        COALESCE(SUM(l.session_duration), 0) as total_duration,
        MAX(l.login_time) as last_login
      FROM users u
      LEFT JOIN user_activity_logs l ON u.id = l.user_id AND ${dateCondition}
      WHERE u.status = 'active'
      GROUP BY u.id, u.name, u.role
      ORDER BY total_duration DESC
      LIMIT 10
    `);

    // Get purpose breakdown
    const [purposeBreakdown] = await req.companyPool.execute(`
      SELECT 
        login_purpose,
        COUNT(*) as count,
        COALESCE(AVG(session_duration), 0) as avg_duration
      FROM user_activity_logs 
      WHERE ${dateCondition}
      GROUP BY login_purpose
      ORDER BY count DESC
      LIMIT 5
    `);

    // Get hourly activity
    const [hourlyActivity] = await req.companyPool.execute(`
      SELECT 
        HOUR(login_time) as hour,
        COUNT(*) as login_count,
        COUNT(DISTINCT user_id) as unique_users
      FROM user_activity_logs 
      WHERE ${dateCondition}
      GROUP BY HOUR(login_time)
      ORDER BY hour
    `);

    res.json({
      success: true,
      summary: summary[0] || {
        active_users: 0,
        total_sessions: 0,
        total_duration_seconds: 0,
        avg_session_duration: 0,
        first_login: null,
        last_activity: null
      },
      userBreakdown: userBreakdown || [],
      purposeBreakdown: purposeBreakdown || [],
      hourlyActivity: hourlyActivity || [],
      period: period,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error fetching activity summary:', error.message);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch activity summary',
      details: error.message
    });
  }
});

// Get table status
router.get('/table-status', async (req, res) => {
  try {
    console.log('🔍 Checking table status for database:', req.companyDatabase);
    
    // Check if tables exist
    const [tables] = await req.companyPool.execute(`
      SELECT TABLE_NAME, TABLE_ROWS 
      FROM INFORMATION_SCHEMA.TABLES 
      WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('user_activity_logs', 'user_activity_details')
    `);

    const tableNames = tables.map(t => t.TABLE_NAME);
    const logsTableExists = tableNames.includes('user_activity_logs');
    const detailsTableExists = tableNames.includes('user_activity_details');
    
    console.log('📊 Tables found:', tableNames);

    // Get sample data if tables exist
    let sampleLogs = [];
    let sampleDetails = [];
    
    if (logsTableExists) {
      try {
        const [logs] = await req.companyPool.execute(
          'SELECT id, user_id, user_name, login_time, status FROM user_activity_logs ORDER BY id DESC LIMIT 3'
        );
        sampleLogs = logs;
      } catch (logError) {
        console.warn('Could not fetch sample logs:', logError.message);
      }
    }
    
    if (detailsTableExists) {
      try {
        const [details] = await req.companyPool.execute(
          'SELECT id, user_id, activity_type, purpose FROM user_activity_details ORDER BY id DESC LIMIT 3'
        );
        sampleDetails = details;
      } catch (detailError) {
        console.warn('Could not fetch sample details:', detailError.message);
      }
    }

    res.json({
      success: true,
      tables: {
        user_activity_logs: logsTableExists,
        user_activity_details: detailsTableExists
      },
      tableInfo: tables,
      sampleData: {
        logs: sampleLogs,
        details: sampleDetails
      },
      message: logsTableExists ? 'Tables are ready' : 'Tables need to be initialized',
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error checking table status:', error.message);
    res.status(500).json({ 
      success: false,
      error: 'Failed to check table status',
      details: error.message
    });
  }
});

// Add test data for development
router.post('/add-test-data', async (req, res) => {
  try {
    const currentUser = req.user;
    
    if (currentUser.role !== 'admin') {
      return res.status(403).json({ 
        success: false,
        error: 'Only administrators can add test data' 
      });
    }

    console.log('🔄 Adding test activity data...');

    // Ensure tables exist
    const tablesReady = await ensureTablesExist(req.companyPool);
    if (!tablesReady) {
      return res.status(400).json({
        success: false,
        error: 'Failed to create tables'
      });
    }

    // Get all active users
    const [users] = await req.companyPool.execute(
      'SELECT id, name FROM users WHERE status = "active" LIMIT 5'
    );
    
    if (users.length === 0) {
      return res.json({
        success: true,
        message: 'No active users found to add test data',
        added: 0
      });
    }

    const purposes = ['regular_login', 'task_work', 'mis_submission', 'admin_work', 'leave_application'];
    const devices = ['Chrome on Windows', 'Firefox on Mac', 'Safari on iPhone', 'Edge on Windows'];
    const statuses = ['logged_in', 'logged_out', 'timeout'];
    const activityTypes = ['task_view', 'task_create', 'mis_submit', 'note_create', 'document_upload'];
    
    let addedCount = 0;
    const today = new Date();
    
    // Add test login/logout data for the past 30 days
    for (let user of users) {
      for (let i = 0; i < 5; i++) { // 5 sessions per user
        const daysAgo = Math.floor(Math.random() * 30);
        const loginTime = new Date(today);
        loginTime.setDate(loginTime.getDate() - daysAgo);
        loginTime.setHours(Math.floor(Math.random() * 24));
        loginTime.setMinutes(Math.floor(Math.random() * 60));
        
        const logoutTime = new Date(loginTime);
        logoutTime.setHours(logoutTime.getHours() + Math.floor(Math.random() * 8) + 1);
        
        const loginPurpose = purposes[Math.floor(Math.random() * purposes.length)];
        const device = devices[Math.floor(Math.random() * devices.length)];
        const status = statuses[Math.floor(Math.random() * statuses.length)];
        const ip = `192.168.1.${Math.floor(Math.random() * 255)}`;
        const sessionDuration = Math.floor((logoutTime - loginTime) / 1000);
        
        try {
          // Insert login/logout log
          await req.companyPool.execute(
            `INSERT INTO user_activity_logs (
              user_id, user_name, login_time, logout_time, 
              login_purpose, logout_purpose, device_info, 
              ip_address, status, session_duration
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              user.id,
              user.name,
              loginTime.toISOString().slice(0, 19).replace('T', ' '),
              logoutTime.toISOString().slice(0, 19).replace('T', ' '),
              loginPurpose,
              'regular_logout',
              device,
              ip,
              status,
              sessionDuration
            ]
          );
          addedCount++;
          
          // Add some activity details (60% chance)
          if (Math.random() > 0.4) {
            const activityType = activityTypes[Math.floor(Math.random() * activityTypes.length)];
            const purpose = `Test ${activityType} activity`;
            
            const activityTime = new Date(loginTime);
            activityTime.setMinutes(activityTime.getMinutes() + Math.floor(Math.random() * 60));
            
            await req.companyPool.execute(
              `INSERT INTO user_activity_details (
                user_id, user_name, activity_type, purpose, 
                description, activity_time
              ) VALUES (?, ?, ?, ?, ?, ?)`,
              [
                user.id,
                user.name,
                activityType,
                purpose,
                `Test description for ${activityType}`,
                activityTime.toISOString().slice(0, 19).replace('T', ' ')
              ]
            );
          }
        } catch (insertError) {
          console.warn('Failed to insert test data:', insertError.message);
        }
      }
    }
    
    console.log(`✅ Added ${addedCount} test activity records`);
    
    res.json({
      success: true,
      message: `Added ${addedCount} test activity records`,
      added: addedCount,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error adding test data:', error.message);
    res.status(500).json({ 
      success: false,
      error: 'Failed to add test data',
      details: error.message
    });
  }
});

// Track user login
router.post('/track-login', async (req, res) => {
  try {
    const currentUser = req.user;
    const { loginPurpose = 'regular_login', deviceInfo, ipAddress } = req.body;
    
    console.log('🔐 Tracking user login:', {
      userId: currentUser.id,
      userName: currentUser.name,
      loginPurpose,
      company: req.companyDatabase
    });

    // Ensure tables exist
    await ensureTablesExist(req.companyPool);

    const [result] = await req.companyPool.execute(
      `INSERT INTO user_activity_logs (
        user_id, user_name, login_time, login_purpose, 
        device_info, ip_address, status
      ) VALUES (?, ?, NOW(), ?, ?, ?, 'logged_in')`,
      [
        currentUser.id,
        currentUser.name,
        loginPurpose,
        deviceInfo || navigator.userAgent,
        ipAddress || req.ip || 'unknown'
      ]
    );

    res.json({
      success: true,
      sessionId: result.insertId,
      message: 'Login tracked successfully',
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error tracking login:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to track login',
      details: error.message
    });
  }
});

// Track user logout
router.post('/track-logout', async (req, res) => {
  try {
    const currentUser = req.user;
    const { logoutPurpose = 'regular_logout', sessionId } = req.body;
    
    console.log('🔐 Tracking user logout:', {
      userId: currentUser.id,
      userName: currentUser.name,
      sessionId,
      company: req.companyDatabase
    });

    if (sessionId) {
      // Update the specific session
      await req.companyPool.execute(
        `UPDATE user_activity_logs 
         SET logout_time = NOW(), 
             logout_purpose = ?,
             status = 'logged_out',
             session_duration = TIMESTAMPDIFF(SECOND, login_time, NOW())
         WHERE id = ? AND user_id = ?`,
        [logoutPurpose, sessionId, currentUser.id]
      );
    } else {
      // Update the latest session for this user
      await req.companyPool.execute(
        `UPDATE user_activity_logs 
         SET logout_time = NOW(), 
             logout_purpose = ?,
             status = 'logged_out',
             session_duration = TIMESTAMPDIFF(SECOND, login_time, NOW())
         WHERE user_id = ? AND logout_time IS NULL
         ORDER BY login_time DESC 
         LIMIT 1`,
        [logoutPurpose, currentUser.id]
      );
    }

    res.json({
      success: true,
      message: 'Logout tracked successfully',
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error tracking logout:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to track logout',
      details: error.message
    });
  }
});

// Track user activity
router.post('/track-activity', async (req, res) => {
  try {
    const currentUser = req.user;
    const { activityType, purpose, description, metadata } = req.body;
    
    console.log('🔍 Tracking user activity:', {
      userId: currentUser.id,
      userName: currentUser.name,
      activityType,
      purpose,
      company: req.companyDatabase
    });

    // Ensure tables exist
    await ensureTablesExist(req.companyPool);

    await req.companyPool.execute(
      `INSERT INTO user_activity_details (
        user_id, user_name, activity_type, purpose, 
        description, metadata, activity_time
      ) VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [
        currentUser.id,
        currentUser.name,
        activityType,
        purpose,
        description || null,
        metadata ? JSON.stringify(metadata) : null
      ]
    );

    res.json({
      success: true,
      message: 'Activity tracked successfully',
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error tracking activity:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to track activity',
      details: error.message
    });
  }
});

// Clean up old data (optional)
router.post('/cleanup-old-data', async (req, res) => {
  try {
    const currentUser = req.user;
    
    if (currentUser.role !== 'admin') {
      return res.status(403).json({ 
        success: false,
        error: 'Only administrators can cleanup data' 
      });
    }

    const { daysToKeep = 90 } = req.body;
    
    // Delete records older than X days
    const [result] = await req.companyPool.execute(
      `DELETE FROM user_activity_logs WHERE login_time < DATE_SUB(NOW(), INTERVAL ? DAY)`,
      [daysToKeep]
    );

    await req.companyPool.execute(
      `DELETE FROM user_activity_details WHERE activity_time < DATE_SUB(NOW(), INTERVAL ? DAY)`,
      [daysToKeep]
    );

    res.json({
      success: true,
      message: `Cleaned up data older than ${daysToKeep} days`,
      deletedLogs: result.affectedRows,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error cleaning up data:', error.message);
    res.status(500).json({ 
      success: false,
      error: 'Failed to cleanup data',
      details: error.message
    });
  }
});

export default router;
// back/routes/api.js - COMPLETE UPDATED VERSION
import express from 'express';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';

const router = express.Router();

// Apply middleware
router.use(switchCompanyDatabase);
router.use(authenticateToken);

// Frequency options - UPDATED WITH MINUTELY AND HOURLY
const frequencyOptions = ['one_time', 'minutely', 'hourly', 'daily', 'weekly', 'monthly', 'quarterly', 'half_year', 'yearly'];
// Validation middleware for tasks

const validateTaskFrequency = (req, res, next) => {
  const { frequency = 'one_time' } = req.body;
  
  console.log('🔍 Frequency validation check:', {
    receivedFrequency: frequency,
    type: typeof frequency,
    validOptions: frequencyOptions,
    isIncluded: frequencyOptions.includes(frequency)
  });
  
  if (frequency && !frequencyOptions.includes(frequency)) {
    console.log('❌ Frequency validation failed:', {
      received: frequency,
      validOptions: frequencyOptions
    });
    
    return res.status(400).json({ 
      error: 'Invalid frequency value',
      received: frequency,
      validOptions: frequencyOptions 
    });
  }
  
  console.log('✅ Frequency validation passed:', frequency);
  next();
};



const calculateNextPeriod = (frequency, currentPeriod) => {
  if (!currentPeriod) return null;
  
  try {
    const [monthName, yearStr] = currentPeriod.split(' ');
    const year = parseInt(yearStr);
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    let monthIndex = monthNames.indexOf(monthName);
    let nextYear = year;
    
    if (monthIndex === -1 || isNaN(year)) {
      return null;
    }
    
    switch (frequency) {
      case 'monthly':
        monthIndex += 1;
        break;
      case 'quarterly':
        monthIndex += 3;
        break;
      case 'half_year':
        monthIndex += 6;
        break;
      case 'yearly':
        nextYear += 1;
        break;
      case 'weekly':
      case 'daily':
        monthIndex += 1;
        break;
      default:
        return null;
    }
    
    if (monthIndex >= 12) {
      monthIndex = monthIndex - 12;
      nextYear += 1;
    }
    
    return `${monthNames[monthIndex]} ${nextYear}`;
  } catch (error) {
    console.error('Error calculating next period:', error);
    return null;
  }
};



// Calculate next occurrence function - FIXED DATE HANDLING


const formatDateForMySQL = (dateString) => {
  if (!dateString) return null;
  
  // If it's already in YYYY-MM-DD format, return as is
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    return dateString;
  }
  
  // If it's an ISO string, extract just the date part
  if (dateString.includes('T')) {
    return dateString.split('T')[0];
  }
  
  // Try to parse the date in local timezone
  try {
    const date = new Date(dateString);
    
    // Get local date components
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    
    return `${year}-${month}-${day}`;
  } catch (error) {
    console.error('Error formatting date:', error);
    return null;
  }
};


router.get('/user-tasks/assignable-users', authenticateToken, async (req, res) => {
  try {
    const currentUserId = req.user.id;
    
    console.log('👥 Fetching assignable users for:', currentUserId);

    // Get all active users except the current user
    const [users] = await req.companyPool.execute(`
      SELECT id, user_id, name, email, role, status 
      FROM users 
      WHERE status = 'active' AND id != ?
      ORDER BY name ASC
    `, [currentUserId]);

    console.log(`✅ Found ${users.length} assignable users`);

    res.json({
      success: true,
      users: users
    });

  } catch (error) {
    console.error('❌ Error fetching assignable users:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch assignable users',
      details: error.message 
    });
  }
});


// ADD MIDDLEWARE TO THIS ROUTE:
router.post('/user-tasks/assign', switchCompanyDatabase, authenticateToken, async (req, res) => {
  let connection;
  try {
    const { 
      title, 
      description, 
      party_name,
      assignedTo, 
      priority = 'medium', 
      dueDate, 
      frequency = 'one_time',
      period
    } = req.body;
    
    const assignedBy = req.user.id;
    const assignedByName = req.user.name;

    console.log('📝 User task assignment request:', {
      title, assignedTo, assignedBy, assignedByName, dueDate, frequency, period
    });

    // Validate required fields
    if (!title || !description || !assignedTo || !dueDate) {
      return res.status(400).json({ 
        success: false,
        error: 'Missing required fields: title, description, assignedTo, dueDate' 
      });
    }

    // Check if assigned user exists and is active
    const [assignedUsers] = await req.companyPool.execute(
      'SELECT id, name FROM users WHERE id = ? AND status = "active"',
      [assignedTo]
    );

    if (assignedUsers.length === 0) {
      return res.status(400).json({ 
        success: false,
        error: 'Invalid user assigned to or user is inactive' 
      });
    }

    const assignedUserName = assignedUsers[0].name;

    // Format due date
    const formattedDueDate = formatDateForMySQL(dueDate);
    if (!formattedDueDate) {
      return res.status(400).json({ 
        success: false,
        error: 'Invalid due date format' 
      });
    }

    // Calculate generated_month based on period or dueDate
    let generatedMonth = null;
    if (period) {
      generatedMonth = period;
    } else {
      // Calculate from due date if period not provided
      const dueDateObj = new Date(formattedDueDate);
      const monthName = dueDateObj.toLocaleString('default', { month: 'long' });
      const year = dueDateObj.getFullYear();
      generatedMonth = `${monthName} ${year}`;
    }

    // Calculate next occurrence and next period for recurring tasks
    let next_occurrence = null;
    let next_period = null;
    const actualIsRecurring = frequency !== 'one_time';
    
    if (actualIsRecurring) {
      next_occurrence = calculateNextOccurrence(frequency, formattedDueDate);
      console.log('📅 Calculated next occurrence:', next_occurrence);
      
      // Calculate next period if period is provided
      if (period) {
        next_period = calculateNextPeriod(frequency, period);
        console.log('📅 Calculated next period:', next_period);
      }
    }

    // Start transaction
    connection = await req.companyPool.getConnection();
    await connection.beginTransaction();

    try {
      // CRITICAL FIX: Check for existing similar tasks
      const [existingTasks] = await connection.execute(
        `SELECT id, title, assignedTo, assignedBy, frequency, status 
         FROM tasks 
         WHERE title = ? 
           AND assignedTo = ? 
           AND assignedBy = ?
           AND frequency = ?
           AND DATE(createdAt) = CURDATE()
           AND created_by_user = true
           AND (status = 'pending' OR status = 'in-progress')
         ORDER BY createdAt DESC
         LIMIT 1`,
        [title.trim(), assignedTo, assignedBy, frequency]
      );

      if (existingTasks.length > 0) {
        console.log('⚠️ Similar task already exists today:', {
          id: existingTasks[0].id,
          title: existingTasks[0].title,
          frequency: existingTasks[0].frequency,
          status: existingTasks[0].status
        });
        
        await connection.rollback();
        return res.status(400).json({
          success: false,
          error: 'You have already assigned a similar task to this user today.',
          existingTaskId: existingTasks[0].id,
          existingTaskTitle: existingTasks[0].title,
          existingTaskStatus: existingTasks[0].status
        });
      }

      // CREATE ONLY ONE TASK (not parent+child)
      let createdTaskId = null;
      let parentTaskId = null;
      
      if (actualIsRecurring) {
        // For recurring tasks, create only one task that will serve as both parent and instance
        const [result] = await connection.execute(
          `INSERT INTO tasks (
            title, description, party_name, assignedTo, assignedBy, assignedByName,
            priority, status, dueDate, frequency, is_recurring, parent_task_id,
            next_occurrence, generated_month, period, next_period, created_by_user
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            title.trim(),
            description.trim(),
            party_name || null,
            assignedTo,
            assignedBy,
            assignedByName,
            priority,
            'pending',
            formattedDueDate,
            frequency,
            true,
            null, // Will be set to self after insert
            next_occurrence,
            generatedMonth,
            period || null,
            next_period,
            true
          ]
        );

        createdTaskId = result.insertId;
        parentTaskId = createdTaskId;

        // Set parent_task_id to self
        await connection.execute(
          'UPDATE tasks SET parent_task_id = ? WHERE id = ?',
          [parentTaskId, parentTaskId]
        );

        console.log(`✅ Created recurring task ${createdTaskId} (will generate future instances)`);
      } else {
        // For one-time tasks, create single task
        const [result] = await connection.execute(
          `INSERT INTO tasks (
            title, description, party_name, assignedTo, assignedBy, assignedByName,
            priority, status, dueDate, frequency, is_recurring,
            generated_month, period, created_by_user
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            title.trim(),
            description.trim(),
            party_name || null,
            assignedTo,
            assignedBy,
            assignedByName,
            priority,
            'pending',
            formattedDueDate,
            frequency,
            false,
            generatedMonth,
            period || null,
            true
          ]
        );

        createdTaskId = result.insertId;
        console.log(`✅ Created one-time task ${createdTaskId}`);
      }

      await connection.commit();

      // Get the created task with full details
      const [createdTasks] = await connection.execute(
        `SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName 
         FROM tasks t 
         LEFT JOIN users u ON t.assignedTo = u.id 
         LEFT JOIN users u2 ON t.assignedBy = u2.id 
         WHERE t.id = ?`,
        [createdTaskId]
      );

      const createdTask = createdTasks[0];

      console.log(`✅ Task assigned successfully by user ${assignedByName} to ${assignedUserName}`);

      return res.status(201).json({
        success: true,
        message: actualIsRecurring ? 
          'Recurring task created successfully!' : 
          'Task assigned successfully!',
        task: createdTask,
        assignedTo: assignedUserName,
        assignedByName: assignedByName,
        is_recurring: actualIsRecurring,
        parent_task_id: parentTaskId,
        generated_month: generatedMonth,
        period: period || null,
        next_occurrence: next_occurrence,
        next_period: next_period
      });

    } catch (error) {
      await connection.rollback();
      console.error('❌ Transaction error:', error);
      throw error;
    } finally {
      if (connection) {
        connection.release();
      }
    }

  } catch (error) {
    console.error('❌ Error assigning user task:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to assign task',
      details: error.message,
      code: error.code
    });
  }
});


router.get('/user-tasks/assigned-by-me',  switchCompanyDatabase ,authenticateToken, async (req, res) => {
  try {
    const assignedBy = req.user.id;
    
    console.log(`📋 Fetching tasks assigned by user: ${assignedBy}`);

    // Get tasks assigned by this user
    const [tasks] = await req.companyPool.execute(
      `SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName
       FROM tasks t 
       LEFT JOIN users u ON t.assignedTo = u.id 
       LEFT JOIN users u2 ON t.assignedBy = u2.id 
       WHERE t.assignedBy = ? AND t.created_by_user = true
       ORDER BY t.createdAt DESC`,
      [assignedBy]
    );

    console.log(`✅ Found ${tasks.length} tasks assigned by user`);

    res.json({
      success: true,
      tasks: tasks
    });

  } catch (error) {
    console.error('❌ Error fetching user-assigned tasks:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch assigned tasks',
      details: error.message 
    });
  }
});

// Get tasks assigned to current user by other users
router.get('/user-tasks/assigned-to-me', switchCompanyDatabase, authenticateToken, async (req, res) => {
  try {
    const assignedTo = req.user.id;
    
    console.log(`📋 Fetching tasks assigned to user: ${assignedTo}`);

    // Get tasks assigned to this user by other users (not admin/system)
    const [tasks] = await req.companyPool.execute(
      `SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName
       FROM tasks t 
       LEFT JOIN users u ON t.assignedTo = u.id 
       LEFT JOIN users u2 ON t.assignedBy = u2.id 
       WHERE t.assignedTo = ? AND t.created_by_user = true
       ORDER BY t.createdAt DESC`,
      [assignedTo]
    );

    console.log(`✅ Found ${tasks.length} tasks assigned to user by other users`);

    res.json({
      success: true,
      tasks: tasks
    });

  } catch (error) {
    console.error('❌ Error fetching tasks assigned to user:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch assigned tasks',
      details: error.message 
    });
  }
});


// Get all tasks
router.get('/tasks', async (req, res) => {
  try {
    console.log('📋 Fetching all tasks...');
    
    const [tasks] = await req.companyPool.execute(`
      SELECT t.*, u.name as assignedUserName 
      FROM tasks t 
      LEFT JOIN users u ON t.assignedTo = u.id 
      ORDER BY t.createdAt DESC 
    `);
    
    console.log(`✅ Found ${tasks.length} tasks`);
    res.json(tasks);
  } catch (error) {
    console.error('❌ Error fetching tasks:', error);
    res.status(500).json({ error: 'Failed to fetch tasks' });
  }
});

router.post('/mis-reminders/send-now', authenticateToken, async (req, res) => {
  try {
    // Only admin can trigger manual reminders
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can send MIS reminders' });
    }

    console.log('🔄 Manual MIS reminder trigger by admin');
    const result = await misReminderService.sendMISReminders();

    res.json({
      message: 'MIS reminders sent manually',
      result: result,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('❌ Error sending MIS reminders:', error);
    res.status(500).json({ 
      error: 'Failed to send MIS reminders',
      details: error.message 
    });
  }
});

router.post('/mis-reminders/test', authenticateToken, async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can test MIS reminders' });
    }

    const { companyDatabase, testPhoneNumber } = req.body;
    
    const result = await misReminderService.testMISReminder(
      companyDatabase || req.companyDatabase, 
      testPhoneNumber
    );

    res.json({
      message: 'MIS reminder test completed',
      testResult: result,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('❌ Error testing MIS reminder:', error);
    res.status(500).json({ 
      error: 'Failed to test MIS reminder',
      details: error.message 
    });
  }
});

router.get('/mis-reminders/status', authenticateToken, async (req, res) => {
  try {
    const companyDatabase = req.companyDatabase;
    const usersWithoutMIS = await misReminderService.getUsersWithoutMIS(companyDatabase);

    res.json({
      company: companyDatabase,
      usersWithoutMIS: usersWithoutMIS.length,
      users: usersWithoutMIS.map(user => ({
        id: user.id,
        name: user.name,
        mobile: user.mobile
      })),
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('❌ Error getting MIS reminder status:', error);
    res.status(500).json({ 
      error: 'Failed to get MIS reminder status',
      details: error.message 
    });
  }
});



// Add this route to allow users to assign tasks to others
router.post('/tasks/assign', authenticateToken, async (req, res) => {
  try {
    const {
      title,
      description,
      assignedTo,
      priority = 'medium',
      dueDate,
      frequency = 'one_time'
    } = req.body;

    const currentUser = req.user;

    console.log('👤 User assigning task:', {
      assignedBy: currentUser.name,
      assignedTo: assignedTo,
      title: title
    });

    // Validate required fields
    if (!title || !description || !assignedTo || !dueDate) {
      return res.status(400).json({ 
        error: 'Missing required fields: title, description, assignedTo, dueDate' 
      });
    }

    // Format the dueDate for MySQL
    const formattedDueDate = formatDateForMySQL(dueDate);
    
    if (!formattedDueDate) {
      return res.status(400).json({ error: 'Invalid due date format' });
    }

    // Verify that assignedTo user exists and is active
    const [users] = await req.companyPool.execute(
      'SELECT id, name, status FROM users WHERE id = ? AND status = "active"',
      [assignedTo]
    );

    if (users.length === 0) {
      return res.status(400).json({ error: 'Assigned user not found or inactive' });
    }

    const assignedUser = users[0];

    // Calculate next occurrence for recurring tasks
    let next_occurrence = null;
    const actualIsRecurring = frequency !== 'one_time';
    if (actualIsRecurring) {
      next_occurrence = calculateNextOccurrence(frequency, formattedDueDate);
    }

    // Create the task
    const [result] = await req.companyPool.execute(
      `INSERT INTO tasks (
        title, description, assignedTo, assignedBy, assignedByName, 
        priority, status, dueDate, frequency, next_occurrence, is_recurring
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title,
        description,
        assignedTo,
        currentUser.id,
        currentUser.name,
        priority,
        'pending',
        formattedDueDate,
        frequency,
        next_occurrence,
        actualIsRecurring
      ]
    );

    console.log(`✅ Task assigned successfully: ${result.insertId} by user ${currentUser.name}`);

    // Fetch the created task with user info
    const [tasks] = await req.companyPool.execute(
      `SELECT t.*, u.name as assignedUserName 
       FROM tasks t 
       LEFT JOIN users u ON t.assignedTo = u.id 
       WHERE t.id = ?`,
      [result.insertId]
    );

    res.status(201).json({
      message: 'Task assigned successfully',
      task: tasks[0]
    });

  } catch (error) {
    console.error('❌ Error assigning task:', error);
    res.status(500).json({ 
      error: 'Failed to assign task: ' + error.message,
      details: error.code
    });
  }
});

// Add this route to get tasks assigned by current user
router.get('/tasks/assigned-by-me', authenticateToken, async (req, res) => {
  try {
    const currentUser = req.user;
    
    console.log(`📋 Fetching tasks assigned by user: ${currentUser.name}`);

    const [tasks] = await req.companyPool.execute(
      `SELECT t.*, u.name as assignedUserName 
       FROM tasks t 
       LEFT JOIN users u ON t.assignedTo = u.id 
       WHERE t.assignedBy = ? 
       ORDER BY t.createdAt DESC`,
      [currentUser.id]
    );

    console.log(`✅ Found ${tasks.length} tasks assigned by user ${currentUser.name}`);
    res.json(tasks);
  } catch (error) {
    console.error('❌ Error fetching tasks assigned by user:', error);
    res.status(500).json({ error: 'Failed to fetch assigned tasks' });
  }
});


// Get tasks by user - FIXED QUERY TO SHOW ALL TASKS INCLUDING COMPLETED RECURRING
// Update the existing getTasksByUser function in back/routes/api.js

// Get tasks by user - UPDATED TO INCLUDE USER-ASSIGNED TASKS
router.get('/tasks/user/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    console.log(`📋 Fetching tasks for user: ${userId}`);
    
    const [tasks] = await req.companyPool.execute(
      `SELECT t.*, u.name as assignedUserName 
       FROM tasks t 
       LEFT JOIN users u ON t.assignedTo = u.id 
       WHERE t.assignedTo = ? 
       ORDER BY 
         CASE 
           WHEN t.status = 'pending' THEN 1
           WHEN t.status = 'in-progress' THEN 2
           WHEN t.status = 'completed' THEN 3
         END,
         t.dueDate ASC`,
      [userId]
    );
    
    console.log(`✅ Found ${tasks.length} tasks for user ${userId}`);
    res.json(tasks);
  } catch (error) {
    console.error('❌ Error fetching user tasks:', error);
    res.status(500).json({ error: 'Failed to fetch user tasks' });
  }
});





// Add this route to back/routes/api.js after other MIS endpoints

// Get combined MIS entries for users on the same date
router.get('/mis-entries/combined', async (req, res) => {
  try {
    const { date } = req.query;
    const { userName } = req.query;
    
    // If no date provided, use today
    const targetDate = date || new Date().toISOString().split('T')[0];
    
    let query = 'SELECT * FROM mis_entries WHERE DATE(date) = ?';
    let params = [targetDate];
    
    if (userName) {
      query += ' AND userName = ?';
      params.push(userName);
    }
    
    query += ' ORDER BY userName, createdAt';
    
    console.log('📊 Fetching combined MIS entries:', { targetDate, userName, query });
    
    // Get all MIS entries for the date
    const [entries] = await req.companyPool.execute(query, params);
    
    console.log(`📊 Found ${entries.length} entries for ${targetDate}`);
    
    // Group by user
    const userGroups = {};
    entries.forEach(entry => {
      if (!userGroups[entry.userName]) {
        userGroups[entry.userName] = [];
      }
      userGroups[entry.userName].push(entry);
    });
    
    // Combine entries for each user
    const combinedData = Object.keys(userGroups).map(userName => {
      const userEntries = userGroups[userName];
      
      console.log(`📊 User ${userName} has ${userEntries.length} entries`);
      
      if (userEntries.length === 1) {
        // Parse JSON fields for single entry
        const entry = userEntries[0];
        return {
          id: entry.id,
          userId: entry.userId,
          userName: entry.userName,
          date: entry.date,
          services: entry.services,
          description: entry.description,
          achievements: entry.achievements,
          challenges: entry.challenges,
          hoursWorked: parseFloat(entry.hoursWorked) || 0,
          clientNames: parseJSONField(entry.clientNames),
          serviceTypes: parseJSONField(entry.serviceTypes),
          workDescriptions: parseJSONField(entry.workDescriptions),
          durations: parseJSONField(entry.durations),
          createdAt: entry.createdAt,
          submissionCount: 1,
          isCombined: false
        };
      }
      
      // Combine multiple entries
      const firstEntry = userEntries[0];
      const combined = {
        id: `combined-${userName}-${targetDate}`,
        userId: firstEntry.userId,
        userName: userName,
        date: targetDate,
        services: '',
        description: '',
        achievements: '',
        challenges: '',
        hoursWorked: 0,
        clientNames: [],
        serviceTypes: [],
        workDescriptions: [],
        durations: [],
        serviceItems: [],
        createdAt: new Date(Math.max(...userEntries.map(e => new Date(e.createdAt).getTime()))).toISOString(),
        submissionCount: userEntries.length,
        isCombined: true
      };
      
      // Helper function to parse JSON fields safely
      const parseField = (field) => {
        if (!field) return [];
        try {
          return typeof field === 'string' ? JSON.parse(field) : field;
        } catch (e) {
          console.error('Error parsing field:', field, e);
          return [];
        }
      };
      
      // Combine all entries
      userEntries.forEach(entry => {
        // Sum hours
        combined.hoursWorked += parseFloat(entry.hoursWorked) || 0;
        
        // Combine text fields
        if (entry.services && entry.services !== 'Empty') {
          if (combined.services) {
            combined.services += ' | ' + entry.services;
          } else {
            combined.services = entry.services;
          }
        }
        
        if (entry.description) {
          if (combined.description) {
            combined.description += ' | ' + entry.description;
          } else {
            combined.description = entry.description;
          }
        }
        
        if (entry.achievements) {
          if (combined.achievements) {
            combined.achievements += ' | ' + entry.achievements;
          } else {
            combined.achievements = entry.achievements;
          }
        }
        
        if (entry.challenges) {
          if (combined.challenges) {
            combined.challenges += ' | ' + entry.challenges;
          } else {
            combined.challenges = entry.challenges;
          }
        }
        
        // Combine arrays
        const entryClientNames = parseField(entry.clientNames);
        const entryServiceTypes = parseField(entry.serviceTypes);
        const entryWorkDescriptions = parseField(entry.workDescriptions);
        const entryDurations = parseField(entry.durations);
        
        // Add client names
        if (Array.isArray(entryClientNames)) {
          entryClientNames.forEach((client, index) => {
            if (client && client !== 'Empty') {
              combined.clientNames.push(client);
              
              // Add corresponding service type if available
              if (entryServiceTypes && entryServiceTypes[index]) {
                combined.serviceTypes.push(entryServiceTypes[index]);
              } else {
                combined.serviceTypes.push('General');
              }
              
              // Add corresponding work description if available
              if (entryWorkDescriptions && entryWorkDescriptions[index]) {
                combined.workDescriptions.push(entryWorkDescriptions[index]);
              } else {
                combined.workDescriptions.push(entry.description || 'Work completed');
              }
              
              // Add corresponding duration if available
              if (entryDurations && entryDurations[index]) {
                combined.durations.push(entryDurations[index]);
              } else {
                combined.durations.push('00:00:00');
              }
            }
          });
        }
      });
      
      // Create service items from combined data
      for (let i = 0; i < combined.clientNames.length; i++) {
        combined.serviceItems.push({
          client: combined.clientNames[i] || 'N/A',
          service: combined.serviceTypes[i] || 'N/A',
          work: combined.workDescriptions[i] || 'No description',
          duration: combined.durations[i] || '00:00:00',
          hours: calculateHoursFromDuration(combined.durations[i]) || 0
        });
      }
      
      return combined;
    });
    
    res.json(combinedData);
    
  } catch (error) {
    console.error('❌ Error fetching combined MIS entries:', error);
    res.status(500).json({ 
      error: 'Failed to fetch combined MIS entries',
      details: error.message 
    });
  }
});



// Helper function to calculate hours from duration
function calculateHoursFromDuration(duration) {
  if (!duration) return 0;
  
  const timeParts = duration.split(':');
  if (timeParts.length >= 2) {
    const hours = parseInt(timeParts[0]) || 0;
    const minutes = parseInt(timeParts[1]) || 0;
    const seconds = timeParts[2] ? parseInt(timeParts[2]) || 0 : 0;
    return hours + (minutes / 60) + (seconds / 3600);
  }
  return 0;
}


// Add this route before the existing routes
router.get('/tasks/available-periods', async (req, res) => {
  try {
    // Generate periods for next 24 months
    const periods = [];
    const currentDate = new Date();
    
    // Add current month
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    
    // Get current month
    const currentMonth = currentDate.getMonth();
    const currentYear = currentDate.getFullYear();
    
    // Generate 24 months (12 before, 12 after current)
    for (let i = -12; i < 12; i++) {
      const date = new Date(currentYear, currentMonth + i, 1);
      const month = monthNames[date.getMonth()];
      const year = date.getFullYear();
      const period = `${month} ${year}`;
      
      periods.push({
        value: period,
        label: period,
        isCurrent: i === 0
      });
    }
    
    // Get current period
    const currentPeriod = `${monthNames[currentMonth]} ${currentYear}`;
    
    res.json({
      success: true,
      periods: periods.map(p => p.label),
      current_period: currentPeriod,
      formatted_periods: periods
    });

  } catch (error) {
    console.error('❌ Error fetching available periods:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch available periods'
    });
  }
});

// In backend/routes/api.js - FIX THE TASK CREATION ROUTE

// Look for this POST /tasks route and fix it:
router.post('/tasks', validateTaskFrequency, async (req, res) => {
  try {
    const { 
      id, 
      title, 
      description, 
      assignedTo, 
      assignedBy, 
      assignedByName, 
      priority = 'medium', 
      status = 'pending', 
      dueDate, 
      frequency = 'one_time',
      period, // This should be coming from frontend
      is_recurring = false,
      parent_task_id = null,
      party_name = null,
      created_by_user = false
    } = req.body;

    console.log('📌 Creating/updating task with date data:', { 
      title, 
      frequency, 
      dueDate,
      period,
      assignedBy,
      assignedByName,
      created_by_user
    });

    // Debug date parsing
    console.log('📅 Date Debug Info:');
    console.log('  Raw dueDate:', dueDate);
    console.log('  Type:', typeof dueDate);
    if (dueDate) {
      const parsedDate = new Date(dueDate);
      console.log('  Parsed as Date:', parsedDate.toString());
      console.log('  Local Day:', parsedDate.getDate());
      console.log('  UTC Day:', parsedDate.getUTCDate());
      console.log('  Timezone Offset:', parsedDate.getTimezoneOffset() / 60, 'hours');
    }

    // Format the dueDate for MySQL
    const formattedDueDate = formatDateForMySQL(dueDate);
    
    if (!formattedDueDate) {
      return res.status(400).json({ 
        success: false,
        error: 'Invalid due date format' 
      });
    }

    console.log('📌 Formatted dueDate for MySQL:', formattedDueDate);

    // Validate required fields
    if (!title || !description || !assignedTo || !formattedDueDate) {
      return res.status(400).json({ 
        success: false,
        error: 'Missing required fields: title, description, assignedTo, dueDate' 
      });
    }

    // Ensure frequency has a proper default
    const actualFrequency = frequency || 'one_time';
    const actualIsRecurring = actualFrequency !== 'one_time';

    // FIX: Calculate generated_month based on period or dueDate
    let generated_month = null; // FIXED: Changed variable name from generatedMonth
    if (period) {
      generated_month = period;
    } else {
      // Calculate from due date if period not provided
      const dueDateObj = new Date(formattedDueDate);
      const monthName = dueDateObj.toLocaleString('default', { month: 'long' });
      const year = dueDateObj.getFullYear();
      generated_month = `${monthName} ${year}`;
    }

    console.log('📅 Calculated generated_month:', generated_month);

    // Calculate next occurrence and next period for recurring tasks
    let next_occurrence = null;
    let next_period = null;
    
    if (actualIsRecurring) {
      next_occurrence = calculateNextOccurrence(actualFrequency, formattedDueDate);
      
      // Calculate next period if period is provided
      if (period) {
        next_period = calculateNextPeriod(actualFrequency, period);
      }
      
      console.log('📅 Calculated:', {
        next_occurrence,
        period,
        next_period
      });
    }

    if (id && id !== '') {
      // Update existing task
      console.log(`📌 Updating task: ${id}`);
      
      await req.companyPool.execute(
        `UPDATE tasks SET 
          title = ?, description = ?, assignedTo = ?, priority = ?, status = ?, 
          dueDate = ?, frequency = ?, next_occurrence = ?, is_recurring = ?, 
          parent_task_id = ?, party_name = ?, generated_month = ?,
          period = ?, next_period = ?
         WHERE id = ?`,
        [
          title, description, assignedTo, priority, status,
          formattedDueDate, actualFrequency, next_occurrence, actualIsRecurring, 
          parent_task_id, party_name, generated_month,
          period || null,
          next_period || null,
          id
        ]
      );
      
      console.log(`✅ Task updated: ${id}`);
      return res.json({ 
        success: true,
        id, 
        message: 'Task updated successfully',
        period: period,
        generated_month: generated_month,
        next_period: next_period
      });
    } else {
      // Create new task
      console.log('📌 Creating new task with period:', period);
      
      // For recurring tasks, set parent_task_id to null initially
      let parentId = parent_task_id;
      let isRecurringParent = false;

      if (actualIsRecurring && !parent_task_id) {
        // This is a parent recurring task
        isRecurringParent = true;
        parentId = null; // Will be set to self after insert
      }

      const [result] = await req.companyPool.execute(
        `INSERT INTO tasks (
          title, description, assignedTo, assignedBy, assignedByName, 
          priority, status, dueDate, frequency, next_occurrence, is_recurring, 
          parent_task_id, party_name, generated_month, period, next_period,
          created_by_user
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          title, description, assignedTo, assignedBy, assignedByName,
          priority, status, formattedDueDate, actualFrequency, next_occurrence, 
          actualIsRecurring, parentId, party_name, generated_month,
          period || null,
          next_period || null,
          created_by_user || false
        ]
      );

      const taskId = result.insertId;

      // If this is a recurring parent task, update the parent_task_id to self
      if (isRecurringParent) {
        await req.companyPool.execute(
          'UPDATE tasks SET parent_task_id = ? WHERE id = ?',
          [taskId, taskId]
        );
        
        console.log(`✅ Recurring parent task created with self-reference: ${taskId}`);
      }

      console.log(`✅ Task created: ${taskId} with period: ${period}`);
      
      return res.json({ 
        success: true,
        id: taskId, 
        message: 'Task created successfully',
        isRecurring: actualIsRecurring,
        isParent: isRecurringParent,
        party_name: party_name,
        period: period,
        generated_month: generated_month,
        due_date: formattedDueDate,
        next_period: next_period
      });
    }
  } catch (error) {
    console.error('❌ Error saving task:', error);
    return res.status(500).json({ 
      success: false,
      error: 'Failed to save task: ' + error.message,
      details: error.code,
      sqlMessage: error.sqlMessage
    });
  }
});

// Add to your api.js routes
router.get('/database/health', async (req, res) => {
  try {
    const health = await checkConnectionHealth(req.companyDatabase);
    res.json(health);
  } catch (error) {
    res.status(500).json({ 
      healthy: false, 
      error: error.message 
    });
  }
});

// Add new endpoint to get tasks by generated month
router.get('/tasks/by-month/:monthYear', async (req, res) => {
  try {
    const { monthYear } = req.params;
    
    console.log(`📆 Fetching tasks for month: ${monthYear}`);

    const [tasks] = await req.companyPool.execute(
      `SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName
       FROM tasks t 
       LEFT JOIN users u ON t.assignedTo = u.id 
       LEFT JOIN users u2 ON t.assignedBy = u2.id 
       WHERE t.generated_month = ? 
       ORDER BY t.dueDate ASC, t.createdAt DESC`,
      [monthYear]
    );

    console.log(`‚úÖ Found ${tasks.length} tasks for month ${monthYear}`);
    
    res.json({
      success: true,
      month: monthYear,
      tasks: tasks,
      count: tasks.length
    });

  } catch (error) {
    console.error('‚ùå Error fetching tasks by month:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch tasks by month' 
    });
  }
});

// Add endpoint to get all unique months with tasks
router.get('/tasks/months', async (req, res) => {
  try {
    console.log('📅 Fetching all months with tasks');
    
    const [months] = await req.companyPool.execute(`
      SELECT DISTINCT generated_month as month
      FROM tasks 
      WHERE generated_month IS NOT NULL 
      ORDER BY 
        STR_TO_DATE(CONCAT('01 ', generated_month), '%d %M %Y') DESC
    `);

    // Format months for frontend
    const monthList = months.map(m => m.month).filter(m => m);
    
    console.log(`‚úÖ Found ${monthList.length} unique months with tasks`);
    
    res.json({
      success: true,
      months: monthList,
      count: monthList.length
    });

  } catch (error) {
    console.error('‚ùå Error fetching months:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch months' 
    });
  }
});

// backend/routes/api.js - FIXED VERSION
const calculateNextOccurrence = (frequency, currentDate = new Date()) => {
  // If currentDate is a string, parse it properly preserving the local date
  let date;
  
  if (typeof currentDate === 'string') {
    // For date strings like "2025-12-20", parse as local date at midnight
    if (/^\d{4}-\d{2}-\d{2}$/.test(currentDate)) {
      // Split and create date in local timezone
      const [year, month, day] = currentDate.split('-').map(Number);
      date = new Date(year, month - 1, day, 0, 0, 0, 0);
    } else if (currentDate.includes('T')) {
      // ISO string - parse normally
      date = new Date(currentDate);
    } else {
      // Other date string formats
      date = new Date(currentDate);
    }
  } else {
    // Already a Date object
    date = new Date(currentDate);
  }
  
  // Store the original day from the input date (LOCAL time)
  const originalLocalDay = date.getDate();
  
  // For debugging
  console.log('📌 calculateNextOccurrence debug:', {
    input: currentDate,
    parsedDate: date.toString(),
    originalLocalDay: originalLocalDay,
    originalUTCDay: date.getUTCDate(),
    frequency: frequency
  });
  
  // Switch based on frequency
  switch (frequency) {
    case 'minutely':
      date.setMinutes(date.getMinutes() + 1);
      break;
    case 'hourly':
      date.setHours(date.getHours() + 1);
      break;
    case 'daily':
      date.setDate(date.getDate() + 1);
      break;
    case 'weekly':
      date.setDate(date.getDate() + 7);
      break;
    case 'monthly':
      // Move to next month and preserve the day
      date.setMonth(date.getMonth() + 1);
      // Check if the day exists in next month
      const nextMonthDays = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
      const newDay = Math.min(originalLocalDay, nextMonthDays);
      date.setDate(newDay);
      break;
    case 'quarterly':
      // Move 3 months ahead and preserve the day
      date.setMonth(date.getMonth() + 3);
      const quarterNextMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0);
      date.setDate(Math.min(originalLocalDay, quarterNextMonth.getDate()));
      break;
    case 'half_year':
      // Move 6 months ahead and preserve the day
      date.setMonth(date.getMonth() + 6);
      const halfYearNextMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0);
      date.setDate(Math.min(originalLocalDay, halfYearNextMonth.getDate()));
      break;
    case 'yearly':
      // Move to next year and preserve the day
      date.setFullYear(date.getFullYear() + 1);
      const yearNextMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0);
      date.setDate(Math.min(originalLocalDay, yearNextMonth.getDate()));
      break;
    default:
      return null; // one_time tasks don't have next occurrence
  }
  
  // Return only date part in YYYY-MM-DD format
  const result = date.toISOString().split('T')[0];
  
  console.log('📌 Next occurrence calculated:', {
    result: result,
    finalDay: date.getDate(),
    finalUTCDay: date.getUTCDate()
  });
  
  return result;
};

// Add endpoint to get monthly task statistics
router.get('/tasks/monthly-stats', async (req, res) => {
  try {
    console.log('📊 Fetching monthly task statistics');
    
    const [stats] = await req.companyPool.execute(`
      SELECT 
        generated_month as month,
        COUNT(*) as total_tasks,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_tasks,
        SUM(CASE WHEN status = 'in-progress' THEN 1 ELSE 0 END) as in_progress_tasks,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_tasks,
        SUM(CASE WHEN is_recurring = 1 THEN 1 ELSE 0 END) as recurring_tasks,
        MIN(dueDate) as earliest_due_date,
        MAX(dueDate) as latest_due_date
      FROM tasks 
      WHERE generated_month IS NOT NULL 
      GROUP BY generated_month
      ORDER BY STR_TO_DATE(CONCAT('01 ', generated_month), '%d %M %Y') DESC
    `);

    console.log(`‚úÖ Found statistics for ${stats.length} months`);
    
    res.json({
      success: true,
      stats: stats,
      count: stats.length
    });

  } catch (error) {
    console.error('‚ùå Error fetching monthly stats:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch monthly stats' 
    });
  }
});

// Add this route to get parties
router.get('/parties', async (req, res) => {
  try {
    const [parties] = await req.companyPool.execute(`
      SELECT DISTINCT party_name 
      FROM notes 
      WHERE party_name IS NOT NULL AND party_name != ''
      ORDER BY party_name
    `);

    // Also get parties from tasks
    const [taskParties] = await req.companyPool.execute(`
      SELECT DISTINCT party_name 
      FROM tasks 
      WHERE party_name IS NOT NULL AND party_name != ''
    `);

    // Combine and deduplicate
    const allParties = [
      ...parties.map(p => p.party_name),
      ...taskParties.map(p => p.party_name)
    ];
    
    const uniqueParties = [...new Set(allParties)].sort();

    res.json({
      success: true,
      parties: uniqueParties,
      count: uniqueParties.length
    });

  } catch (error) {
    console.error('❌ Error fetching parties:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch parties'
    });
  }
});

// In backend/routes/api.js - Add these helper functions and update the task creation route

// Helper function to parse month-year string (format: "March 2024")
const parseMonthYear = (monthYearStr) => {
  if (!monthYearStr) return new Date();
  
  try {
    const [monthName, yearStr] = monthYearStr.split(' ');
    const year = parseInt(yearStr);
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    const month = monthNames.indexOf(monthName);
    
    if (month !== -1 && !isNaN(year)) {
      return new Date(year, month, 1);
    }
  } catch (error) {
    console.error('Error parsing month-year:', error);
  }
  
  return new Date();
};

// Helper function to format date to month-year string
const formatMonthYear = (date) => {
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const month = monthNames[date.getMonth()];
  const year = date.getFullYear();
  return `${month} ${year}`;
};

// Calculate next period based on frequency
// const calculateNextPeriod = (frequency, currentPeriod) => {
//   const currentDate = parseMonthYear(currentPeriod);
  
//   switch (frequency) {
//     case 'monthly':
//       currentDate.setMonth(currentDate.getMonth() + 1);
//       break;
//     case 'quarterly':
//       currentDate.setMonth(currentDate.getMonth() + 3);
//       break;
//     case 'half_year':
//       currentDate.setMonth(currentDate.getMonth() + 6);
//       break;
//     case 'yearly':
//       currentDate.setFullYear(currentDate.getFullYear() + 1);
//       break;
//     case 'weekly':
//       // For weekly tasks, add 4 weeks (approximately a month)
//       currentDate.setDate(currentDate.getDate() + 28);
//       break;
//     case 'daily':
//       // For daily tasks, add 30 days (approximately a month)
//       currentDate.setDate(currentDate.getDate() + 30);
//       break;
//     default:
//       // For one_time, minutely, hourly - no period increment
//       return null;
//   }
  
//   return formatMonthYear(currentDate);
// };

// Generate period schedule for preview
const generatePeriodSchedule = (frequency, startPeriod, count = 6) => {
  if (frequency === 'one_time' || !startPeriod) {
    return [];
  }
  
  const schedule = [];
  let currentPeriod = startPeriod;
  
  for (let i = 0; i < count; i++) {
    schedule.push({
      period: currentPeriod,
      sequence: i + 1
    });
    
    const nextPeriod = calculateNextPeriod(frequency, currentPeriod);
    if (!nextPeriod) break;
    currentPeriod = nextPeriod;
  }
  
  return schedule;
};



// Add endpoint to get period schedule for preview
router.post('/tasks/period-schedule', (req, res) => {
  try {
    const { frequency, period, count = 6 } = req.body;
    
    if (!frequency || !period) {
      return res.status(400).json({ 
        error: 'Frequency and period are required' 
      });
    }
    
    const schedule = generatePeriodSchedule(frequency, period, count);
    
    res.json({
      success: true,
      frequency: frequency,
      start_period: period,
      schedule: schedule,
      count: schedule.length
    });
    
  } catch (error) {
    console.error('❌ Error generating period schedule:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to generate period schedule' 
    });
  }
});

// Update the task completion route
router.put('/tasks/:id/complete', async (req, res) => {
  try {
    const { id } = req.params;
    const { completedBy } = req.body;
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`✅ User ${completedBy} attempting to complete task: ${id}`);

    // Get the task first
    const [tasks] = await req.companyPool.execute(
      'SELECT * FROM tasks WHERE id = ?',
      [id]
    );

    if (tasks.length === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'Task not found' 
      });
    }

    const task = tasks[0];

    // PERMISSION CHECK: Who can complete this task?
    let canComplete = false;
    
    if (currentUserRole === 'admin') {
      canComplete = true;
      console.log(`✅ Admin permission granted for task completion`);
    } else if (task.assignedTo.toString() === currentUserId.toString()) {
      canComplete = true;
      console.log(`✅ User is assigned to this task, permission granted`);
    } else if (task.created_by_user && task.assignedBy.toString() === currentUserId.toString()) {
      canComplete = true;
      console.log(`✅ User created this task, permission granted`);
    }

    if (!canComplete) {
      console.log(`❌ Permission denied for user ${currentUserId} to complete task ${id}`);
      return res.status(403).json({
        success: false,
        error: 'You do not have permission to complete this task. Only admins, assigned users, or task creators can complete tasks.'
      });
    }

    // Update task status to completed
    await req.companyPool.execute(
      'UPDATE tasks SET status = "completed", completedAt = NOW() WHERE id = ?',
      [id]
    );

    console.log(`✅ Task ${id} marked as completed by user ${completedBy}`);

    let recurringMessage = '';
    
    // If it's a recurring task, inform about next scheduled generation
    if (task.is_recurring && task.frequency !== 'one_time') {
      let nextGenInfo = '';
      
      // Get information about next scheduled generation from parent task
      let parentTaskId = task.parent_task_id || task.id;
      const [parentTasks] = await req.companyPool.execute(
        'SELECT * FROM tasks WHERE id = ?',
        [parentTaskId]
      );
      
      if (parentTasks.length > 0) {
        const parentTask = parentTasks[0];
        
        if (parentTask.next_occurrence) {
          const nextDate = new Date(parentTask.next_occurrence);
          const formattedDate = nextDate.toLocaleDateString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
          });
          
          // Calculate next period
          let nextPeriodInfo = '';
          if (task.period || task.generated_month) {
            const currentPeriod = task.period || task.generated_month;
            const nextPeriod = calculateNextPeriod(task.frequency, currentPeriod);
            if (nextPeriod) {
              nextPeriodInfo = ` for period ${nextPeriod}`;
            }
          }
          
          nextGenInfo = ` Next instance will be automatically generated on ${formattedDate}${nextPeriodInfo} based on ${task.frequency} schedule.`;
        } else {
          nextGenInfo = ` Next instance will be automatically generated based on ${task.frequency} schedule.`;
        }
      }
      
      recurringMessage = nextGenInfo;
    }

    res.json({ 
      success: true,
      message: 'Task completed successfully!' + recurringMessage,
      taskId: id,
      isRecurring: task.is_recurring,
      frequency: task.frequency,
      nextGeneration: task.next_occurrence || null
    });

  } catch (error) {
    console.error('❌ Error completing task:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to complete task: ' + error.message
    });
  }
});


// In backend/routes/api.js - Add this endpoint for testing
router.post('/tasks/:id/force-next-instance', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    
    // Check if user is admin
    if (req.user.role !== 'admin') {
      return res.status(403).json({ 
        success: false,
        error: 'Only administrators can force task generation' 
      });
    }

    console.log(`⚡ Admin forcing next instance generation for task: ${id}`);

    // Get the parent task
    const [tasks] = await req.companyPool.execute(
      `SELECT * FROM tasks WHERE id = ? OR parent_task_id = ?`,
      [id, id]
    );

    if (tasks.length === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'Task not found' 
      });
    }

    const parentTask = tasks.find(t => t.id === t.parent_task_id) || tasks[0];

    // Get the last instance
    const [lastInstances] = await req.companyPool.execute(`
      SELECT * FROM tasks 
      WHERE parent_task_id = ? 
        AND id != ?
      ORDER BY dueDate DESC 
      LIMIT 1
    `, [parentTask.id, parentTask.id]);

    let instanceDueDate;
    let instancePeriod;
    
    if (lastInstances.length > 0 && lastInstances[0].dueDate) {
      // Calculate next due date based on last instance's due date
      const lastDueDate = new Date(lastInstances[0].dueDate);
      instanceDueDate = calculateNextOccurrence(parentTask.frequency, lastDueDate);
      
      // Calculate next period based on last instance's period
      if (lastInstances[0].period) {
        instancePeriod = calculateNextPeriod(parentTask.frequency, lastInstances[0].period);
      } else if (lastInstances[0].generated_month) {
        instancePeriod = calculateNextPeriod(parentTask.frequency, lastInstances[0].generated_month);
      }
    } else {
      // First instance - use parent's next_occurrence or dueDate
      if (parentTask.next_occurrence) {
        instanceDueDate = new Date(parentTask.next_occurrence);
      } else {
        instanceDueDate = new Date(parentTask.dueDate);
      }
      
      // First instance uses parent's period
      instancePeriod = parentTask.period || parentTask.generated_month;
    }

    // Calculate period if not set
    if (!instancePeriod) {
      const monthName = instanceDueDate.toLocaleString('default', { month: 'long' });
      const year = instanceDueDate.getFullYear();
      instancePeriod = `${monthName} ${year}`;
    }

    // Create new task instance immediately
    const [result] = await req.companyPool.execute(
      `INSERT INTO tasks (
        title, description, party_name, assignedTo, assignedBy, assignedByName,
        priority, status, dueDate, frequency, is_recurring, parent_task_id,
        created_by_user, generated_month, period, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        parentTask.title,
        parentTask.description,
        parentTask.party_name || null,
        parentTask.assignedTo,
        parentTask.assignedBy,
        parentTask.assignedByName,
        parentTask.priority,
        'pending',
        instanceDueDate.toISOString().split('T')[0],
        parentTask.frequency,
        true,
        parentTask.id,
        parentTask.created_by_user || false,
        instancePeriod,
        instancePeriod
      ]
    );

    // Calculate next occurrence for parent task
    const nextOccurrence = calculateNextOccurrence(parentTask.frequency, instanceDueDate);
    const nextOccurrenceString = nextOccurrence ? nextOccurrence.toISOString().split('T')[0] : null;
    
    // Calculate next period for parent task
    const nextPeriod = calculateNextPeriod(parentTask.frequency, instancePeriod);
    
    // Update parent task's next_occurrence and next_period
    await req.companyPool.execute(
      'UPDATE tasks SET next_occurrence = ?, next_period = ? WHERE id = ?',
      [nextOccurrenceString, nextPeriod, parentTask.id]
    );

    console.log(`✅ Force-generated instance ${result.insertId} for parent task ${parentTask.id}`);

    res.json({
      success: true,
      message: 'Next instance generated successfully!',
      newInstanceId: result.insertId,
      dueDate: instanceDueDate.toISOString().split('T')[0],
      period: instancePeriod,
      nextOccurrence: nextOccurrenceString,
      nextPeriod: nextPeriod
    });

  } catch (error) {
    console.error('❌ Error force-generating next instance:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to generate next instance: ' + error.message
    });
  }
});


// Add endpoint to manually generate next instance for a recurring task
router.post('/tasks/:id/generate-next', async (req, res) => {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`🔄 Manually generating next instance for parent task: ${id}`);

    // Check if user is admin
    if (currentUserRole !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Only administrators can manually generate task instances'
      });
    }

    // Get the parent task
    const [tasks] = await req.companyPool.execute(
      'SELECT * FROM tasks WHERE id = ? AND parent_task_id = id AND is_recurring = true',
      [id]
    );

    if (tasks.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Parent recurring task not found'
      });
    }

    const parentTask = tasks[0];

    // Start transaction
    const connection = await req.companyPool.getConnection();
    await connection.beginTransaction();

    try {
      // Get the last instance's due date
      const [lastInstance] = await connection.execute(`
        SELECT dueDate, period 
        FROM tasks 
        WHERE parent_task_id = ? 
          AND id != ?
        ORDER BY dueDate DESC 
        LIMIT 1
      `, [id, id]);

      let instanceDueDate;
      let instancePeriod;
      
      if (lastInstance.length > 0 && lastInstance[0].dueDate) {
        // Calculate next due date based on last instance's due date
        const lastDueDate = new Date(lastInstance[0].dueDate);
        instanceDueDate = calculateNextOccurrence(parentTask.frequency, lastDueDate);
        
        // Calculate next period based on last instance's period
        if (lastInstance[0].period) {
          instancePeriod = calculateNextPeriod(parentTask.frequency, lastInstance[0].period);
        }
      } else {
        // First instance - use parent's next_occurrence or dueDate
        if (parentTask.next_occurrence) {
          instanceDueDate = new Date(parentTask.next_occurrence);
        } else {
          instanceDueDate = new Date(parentTask.dueDate);
        }
        
        // First instance uses parent's period
        instancePeriod = parentTask.period;
      }

      // Calculate period if not set
      if (!instancePeriod) {
        const monthName = instanceDueDate.toLocaleString('default', { month: 'long' });
        const year = instanceDueDate.getFullYear();
        instancePeriod = `${monthName} ${year}`;
      }

      // Create new task instance
      const [result] = await connection.execute(
        `INSERT INTO tasks (
          title, description, party_name, assignedTo, assignedBy, assignedByName,
          priority, status, dueDate, frequency, is_recurring, parent_task_id,
          created_by_user, generated_month, period, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          parentTask.title,
          parentTask.description,
          parentTask.party_name || null,
          parentTask.assignedTo,
          parentTask.assignedBy,
          parentTask.assignedByName,
          parentTask.priority,
          'pending',
          instanceDueDate.toISOString().split('T')[0],
          parentTask.frequency,
          true,
          id,
          parentTask.created_by_user || false,
          instancePeriod,
          instancePeriod
        ]
      );

      const newInstanceId = result.insertId;

      // Calculate next occurrence for parent task
      const nextOccurrence = calculateNextOccurrence(parentTask.frequency, instanceDueDate);
      const nextOccurrenceString = nextOccurrence.toISOString().split('T')[0];
      
      // Calculate next period for parent task
      const nextPeriod = calculateNextPeriod(parentTask.frequency, instancePeriod);
      
      // Update parent task's next_occurrence and next_period
      await connection.execute(
        'UPDATE tasks SET next_occurrence = ?, next_period = ? WHERE id = ?',
        [nextOccurrenceString, nextPeriod, id]
      );

      await connection.commit();

      console.log(`✅ Successfully generated instance ${newInstanceId} for parent task ${id}`);

      res.json({
        success: true,
        message: 'Next instance generated successfully',
        parentTaskId: id,
        newInstanceId: newInstanceId,
        dueDate: instanceDueDate.toISOString().split('T')[0],
        period: instancePeriod,
        nextOccurrence: nextOccurrenceString,
        nextPeriod: nextPeriod
      });

    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

  } catch (error) {
    console.error('❌ Error generating next instance:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to generate next instance: ' + error.message
    });
  }
});


// Add this endpoint after existing task routes (around line 800-850)

// Get task instances for a parent task
router.get('/tasks/:id/instances', async (req, res) => {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`📋 Fetching instances for parent task: ${id}`);

    // Get the parent task first to check permissions
    const [parentTasks] = await req.companyPool.execute(
      'SELECT * FROM tasks WHERE id = ?',
      [id]
    );

    if (parentTasks.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Task not found'
      });
    }

    const parentTask = parentTasks[0];

    // Check permissions
    let canView = false;
    if (currentUserRole === 'admin') {
      canView = true;
    } else if (parentTask.assignedTo.toString() === currentUserId.toString()) {
      canView = true;
    } else if (parentTask.assignedBy.toString() === currentUserId.toString()) {
      canView = true;
    } else if (parentTask.created_by_user && parentTask.assignedBy.toString() === currentUserId.toString()) {
      canView = true;
    }

    if (!canView) {
      return res.status(403).json({
        success: false,
        error: 'You do not have permission to view instances of this task'
      });
    }

    // Get all instances of this parent task
    const [instances] = await req.companyPool.execute(
      `SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName
       FROM tasks t 
       LEFT JOIN users u ON t.assignedTo = u.id 
       LEFT JOIN users u2 ON t.assignedBy = u2.id 
       WHERE t.parent_task_id = ? 
         AND t.id != ?
       ORDER BY t.dueDate DESC, t.createdAt DESC`,
      [id, id]
    );

    console.log(`✅ Found ${instances.length} instances for parent task ${id}`);

    res.json({
      success: true,
      parentTask: {
        id: parentTask.id,
        title: parentTask.title,
        frequency: parentTask.frequency,
        status: parentTask.status,
        assignedTo: parentTask.assignedTo,
        assignedByName: parentTask.assignedByName,
        generated_month: parentTask.generated_month,
        period: parentTask.period,
        next_occurrence: parentTask.next_occurrence,
        next_period: parentTask.next_period
      },
      instances: instances,
      total: instances.length
    });

  } catch (error) {
    console.error('❌ Error fetching task instances:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch task instances: ' + error.message
    });
  }
});

// Add endpoint to check parent task generation status
router.get('/tasks/:id/generation-status', async (req, res) => {
  try {
    const { id } = req.params;

    // Get parent task and its instances
    const [parentTask] = await req.companyPool.execute(
      'SELECT * FROM tasks WHERE id = ? AND parent_task_id = id AND is_recurring = true',
      [id]
    );

    if (parentTask.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Parent recurring task not found'
      });
    }

    const parent = parentTask[0];

    // Get all instances
    const [instances] = await req.companyPool.execute(
      `SELECT id, dueDate, status, completedAt, period, generated_month
       FROM tasks 
       WHERE parent_task_id = ? AND id != ?
       ORDER BY dueDate DESC`,
      [id, id]
    );

    // Calculate next expected generation
    let nextExpectedDate = null;
    let nextExpectedPeriod = null;
    
    if (instances.length > 0) {
      const lastInstance = instances[0];
      const lastDueDate = new Date(lastInstance.dueDate);
      nextExpectedDate = calculateNextOccurrence(parent.frequency, lastDueDate);
      
      if (lastInstance.period) {
        nextExpectedPeriod = calculateNextPeriod(parent.frequency, lastInstance.period);
      }
    } else if (parent.next_occurrence) {
      nextExpectedDate = new Date(parent.next_occurrence);
      nextExpectedPeriod = parent.next_period;
    }

    res.json({
      success: true,
      parentTask: {
        id: parent.id,
        title: parent.title,
        frequency: parent.frequency,
        status: parent.status,
        next_occurrence: parent.next_occurrence,
        next_period: parent.next_period
      },
      instances: {
        total: instances.length,
        completed: instances.filter(i => i.status === 'completed').length,
        pending: instances.filter(i => i.status === 'pending').length,
        inProgress: instances.filter(i => i.status === 'in-progress').length,
        list: instances
      },
      nextGeneration: {
        expectedDate: nextExpectedDate ? nextExpectedDate.toISOString().split('T')[0] : null,
        expectedPeriod: nextExpectedPeriod,
        isDue: nextExpectedDate ? new Date(nextExpectedDate) <= new Date() : false
      }
    });

  } catch (error) {
    console.error('❌ Error checking generation status:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to check generation status'
    });
  }
});

// Helper function to format date for display
const formatDateForDisplay = (dateString) => {
  if (!dateString) return '';
  try {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  } catch (error) {
    return dateString;
  }
};


// In back/routes/api.js - ADD THESE DEBUG ENDPOINTS
// Debug endpoint to check task structure
router.get('/debug/task-structure', async (req, res) => {
  try {
    const [tasks] = await req.companyPool.execute(`
      SELECT 
        id,
        title,
        frequency,
        is_recurring,
        parent_task_id,
        next_occurrence,
        dueDate,
        status
      FROM tasks 
      ORDER BY id
    `);
    
    res.json({
      totalTasks: tasks.length,
      tasks: tasks
    });
  } catch (error) {
    console.error('Error fetching task structure:', error);
    res.status(500).json({ error: 'Failed to fetch task structure' });
  }
});


// Add this route to handle task status updates without affecting scheduling
router.put('/tasks/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`📝 User ${currentUserId} attempting to update task ${id} status to: ${status}`);

    // Validate status
    if (!status || !['pending', 'in-progress', 'completed'].includes(status)) {
      return res.status(400).json({ 
        success: false,
        error: 'Invalid status value. Must be "pending", "in-progress", or "completed"' 
      });
    }

    // Get the task first
    const [tasks] = await req.companyPool.execute(
      'SELECT * FROM tasks WHERE id = ?',
      [id]
    );

    if (tasks.length === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'Task not found' 
      });
    }

    const task = tasks[0];

    // PERMISSION CHECK: Who can update this task status?
    let canUpdate = false;
    
    if (currentUserRole === 'admin') {
      canUpdate = true;
      console.log(`✅ Admin permission granted for status update`);
    } else if (task.assignedTo.toString() === currentUserId.toString()) {
      canUpdate = true;
      console.log(`✅ User is assigned to this task, permission granted`);
    } else if (task.created_by_user && task.assignedBy.toString() === currentUserId.toString()) {
      canUpdate = true;
      console.log(`✅ User created this task, permission granted`);
    }

    if (!canUpdate) {
      console.log(`❌ Permission denied for user ${currentUserId} to update task ${id}`);
      return res.status(403).json({
        success: false,
        error: 'You do not have permission to update this task status. Only admins, assigned users, or task creators can update tasks.'
      });
    }

    // Prepare update data
    let updateQuery = 'UPDATE tasks SET status = ?, updatedAt = NOW()';
    let updateParams = [status];

    // If completing the task, set completedAt
    if (status === 'completed') {
      updateQuery += ', completedAt = NOW()';
    } else if (status !== 'completed' && task.status === 'completed') {
      // If changing from completed to another status, clear completedAt
      updateQuery += ', completedAt = NULL';
    }

    updateQuery += ' WHERE id = ?';
    updateParams.push(id);

    // Update task status
    await req.companyPool.execute(updateQuery, updateParams);

    console.log(`✅ Task ${id} status updated to: ${status} by user ${currentUserId}`);

    let scheduleMessage = '';
    if (status === 'completed' && task.is_recurring && task.frequency !== 'one_time') {
      // Get next scheduled generation info
      if (task.next_occurrence) {
        const nextDate = new Date(task.next_occurrence);
        const formattedDate = nextDate.toLocaleDateString('en-US', {
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric'
        });
        scheduleMessage = ` Next instance will be automatically generated on ${formattedDate} based on ${task.frequency} schedule.`;
      } else {
        scheduleMessage = ` Next instance will be automatically generated based on ${task.frequency} schedule.`;
      }
    }

    res.json({ 
      success: true,
      message: `Task status updated to ${status} successfully!${scheduleMessage}`,
      taskId: id,
      newStatus: status,
      isRecurring: task.is_recurring,
      frequency: task.frequency
    });

  } catch (error) {
    console.error('❌ Error updating task status:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to update task status: ' + error.message
    });
  }
});


router.get('/tasks/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`📋 Fetching task ${id} for user ${currentUserId}`);

    // Get the task with user info
    const [tasks] = await req.companyPool.execute(
      `SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName
       FROM tasks t 
       LEFT JOIN users u ON t.assignedTo = u.id 
       LEFT JOIN users u2 ON t.assignedBy = u2.id 
       WHERE t.id = ?`,
      [id]
    );

    if (tasks.length === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'Task not found' 
      });
    }

    const task = tasks[0];

    // PERMISSION CHECK: Who can view this task?
    let canView = false;
    
    if (currentUserRole === 'admin') {
      // Admin can view any task
      canView = true;
    } else if (task.assignedTo.toString() === currentUserId.toString()) {
      // User assigned to the task can view it
      canView = true;
    } else if (task.assignedBy.toString() === currentUserId.toString()) {
      // User who assigned the task can view it
      canView = true;
    } else if (task.created_by_user && task.assignedBy.toString() === currentUserId.toString()) {
      // User who created this task can view it
      canView = true;
    }

    if (!canView) {
      return res.status(403).json({
        success: false,
        error: 'You do not have permission to view this task.'
      });
    }

    console.log(`✅ Task ${id} retrieved successfully`);
    
    res.json({
      success: true,
      task: task
    });

  } catch (error) {
    console.error('❌ Error fetching task:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch task: ' + error.message
    });
  }
});


router.put('/tasks/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { 
      title, 
      description, 
      party_name,
      priority, 
      status, 
      dueDate 
    } = req.body;
    
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`🔄 User ${currentUserId} attempting to update task ${id}`);

    // Get the task first
    const [tasks] = await req.companyPool.execute(
      'SELECT * FROM tasks WHERE id = ?',
      [id]
    );

    if (tasks.length === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'Task not found' 
      });
    }

    const task = tasks[0];

    // PERMISSION CHECK: Who can update this task?
    let canUpdate = false;
    
    if (currentUserRole === 'admin') {
      // Admin can update any task
      canUpdate = true;
      console.log(`✅ Admin permission granted for full update`);
    } else if (task.assignedTo.toString() === currentUserId.toString()) {
      // User assigned to the task can update it
      canUpdate = true;
      console.log(`✅ User is assigned to this task, permission granted`);
    } else if (task.created_by_user && task.assignedBy.toString() === currentUserId.toString()) {
      // User who created this task can update it
      canUpdate = true;
      console.log(`✅ User created this task, permission granted`);
    }

    if (!canUpdate) {
      console.log(`❌ Permission denied for user ${currentUserId} to update task ${id}`);
      return res.status(403).json({
        success: false,
        error: 'You do not have permission to update this task. Only admins, assigned users, or task creators can update tasks.'
      });
    }

    // Prepare update data (non-admin users can only update certain fields)
    const updateFields = [];
    const updateParams = [];

    if (title !== undefined) {
      updateFields.push('title = ?');
      updateParams.push(title);
    }

    if (description !== undefined) {
      updateFields.push('description = ?');
      updateParams.push(description);
    }

    if (party_name !== undefined) {
      updateFields.push('party_name = ?');
      updateParams.push(party_name);
    }

    if (priority !== undefined) {
      updateFields.push('priority = ?');
      updateParams.push(priority);
    }

    if (status !== undefined) {
      updateFields.push('status = ?');
      updateParams.push(status);
      
      // Handle completedAt for status changes
      if (status === 'completed') {
        updateFields.push('completedAt = NOW()');
      } else if (task.status === 'completed' && status !== 'completed') {
        updateFields.push('completedAt = NULL');
      }
    }

    if (dueDate !== undefined) {
      updateFields.push('dueDate = ?');
      updateParams.push(dueDate);
    }

    // Always update the updatedAt timestamp
    updateFields.push('updatedAt = NOW()');

    if (updateFields.length === 0) {
      return res.status(400).json({ 
        success: false,
        error: 'No fields to update' 
      });
    }

    updateParams.push(id);

    const updateQuery = `UPDATE tasks SET ${updateFields.join(', ')} WHERE id = ?`;
    
    await req.companyPool.execute(updateQuery, updateParams);

    console.log(`✅ Task ${id} updated successfully by user ${currentUserId}`);

    // Get the updated task
    const [updatedTasks] = await req.companyPool.execute(
      'SELECT * FROM tasks WHERE id = ?',
      [id]
    );

    res.json({
      success: true,
      message: 'Task updated successfully!',
      task: updatedTasks[0]
    });

  } catch (error) {
    console.error('❌ Error updating task:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to update task: ' + error.message
    });
  }
});

router.get('/tasks/all', async (req, res) => {
  try {
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`📋 Fetching all tasks for user ${currentUserId} (role: ${currentUserRole})`);

    let query = '';
    let params = [];

    if (currentUserRole === 'admin') {
      // Admin can see all tasks
      query = `
        SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id 
        ORDER BY t.createdAt DESC
      `;
    } else {
      // Regular users can see:
      // 1. Tasks assigned to them
      // 2. Tasks they assigned to others (user-to-user tasks)
      // 3. Admin tasks that are public/visible to all
      query = `
        SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id 
        WHERE (
          t.assignedTo = ? OR 
          (t.created_by_user = true AND t.assignedBy = ?) OR
          (t.created_by_user = false AND t.is_public = true)
        )
        ORDER BY t.createdAt DESC
      `;
      params = [currentUserId, currentUserId];
    }

    const [tasks] = await req.companyPool.execute(query, params);

    console.log(`✅ Found ${tasks.length} tasks for user ${currentUserId}`);

    res.json({
      success: true,
      tasks: tasks,
      total: tasks.length
    });

  } catch (error) {
    console.error('❌ Error fetching all tasks:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch tasks: ' + error.message
    });
  }
});




// Stop a recurring task (admin only)
router.put('/tasks/:id/stop-recurring', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const companyDatabase = req.companyDatabase;
    
    // Check if user is admin
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can stop recurring tasks' });
    }
    
    const success = await taskScheduler.stopRecurringTask(id, companyDatabase);
    
    if (success) {
      res.json({ message: 'Recurring task stopped successfully' });
    } else {
      res.status(500).json({ error: 'Failed to stop recurring task' });
    }
  } catch (error) {
    console.error('Error stopping recurring task:', error);
    res.status(500).json({ error: 'Failed to stop recurring task' });
  }
});

// Start a recurring task (admin only)
router.put('/tasks/:id/start-recurring', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const companyDatabase = req.companyDatabase;
    
    // Check if user is admin
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can start recurring tasks' });
    }
    
    const success = await taskScheduler.startRecurringTask(id, companyDatabase);
    
    if (success) {
      res.json({ message: 'Recurring task started successfully' });
    } else {
      res.status(500).json({ error: 'Failed to start recurring task' });
    }
  } catch (error) {
    console.error('Error starting recurring task:', error);
    res.status(500).json({ error: 'Failed to start recurring task' });
  }
});


// Fix recurring task structure
router.put('/tasks/:id/fix-recurring', async (req, res) => {
  try {
    const { id } = req.params;
    
    // Make sure the task is properly set up as a recurring parent
    await req.companyPool.execute(
      'UPDATE tasks SET is_recurring = true, parent_task_id = ? WHERE id = ?',
      [id, id]
    );
    
    // Set next_occurrence to today if null
    const today = new Date().toISOString().split('T')[0];
    await req.companyPool.execute(
      'UPDATE tasks SET next_occurrence = ? WHERE id = ? AND next_occurrence IS NULL',
      [today, id]
    );
    
    res.json({ 
      message: 'Task fixed as recurring parent',
      taskId: id
    });
    
  } catch (error) {
    console.error('Error fixing task:', error);
    res.status(500).json({ error: 'Failed to fix task' });
  }
});


// Cleanup orphaned tasks (admin only)
router.post('/tasks/cleanup-orphaned', authenticateToken, async (req, res) => {
  try {
    const companyDatabase = req.companyDatabase;
    
    // Check if user is admin
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can cleanup orphaned tasks' });
    }
    
    const cleanedCount = await taskScheduler.cleanupOrphanedTasks(companyDatabase);
    
    res.json({ 
      message: `Cleaned up ${cleanedCount} orphaned tasks successfully`,
      cleanedCount 
    });
  } catch (error) {
    console.error('Error cleaning up orphaned tasks:', error);
    res.status(500).json({ error: 'Failed to cleanup orphaned tasks' });
  }
});


// Create a test minutely task
router.post('/test-minutely-task', async (req, res) => {
  try {
    const { assignedTo = '3', assignedBy = '2', assignedByName = 'Rajan' } = req.body;
    const today = new Date().toISOString().split('T')[0];
    
    // Create parent recurring task
    const [result] = await req.companyPool.execute(
      `INSERT INTO tasks (
        title, description, assignedTo, assignedBy, assignedByName,
        priority, status, dueDate, frequency, is_recurring, parent_task_id, next_occurrence
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'Test Minutely Task',
        'This is a test minutely recurring task',
        assignedTo,
        assignedBy,
        assignedByName,
        'medium',
        'pending',
        today,
        'minutely',
        true,
        null, // Will be set to self after insert
        today
      ]
    );
    
    const taskId = result.insertId;
    
    // Set parent_task_id to self
    await req.companyPool.execute(
      'UPDATE tasks SET parent_task_id = ? WHERE id = ?',
      [taskId, taskId]
    );
    
    // Create first instance immediately
    const [instanceResult] = await req.companyPool.execute(
      `INSERT INTO tasks (
        title, description, assignedTo, assignedBy, assignedByName,
        priority, status, dueDate, frequency, is_recurring, parent_task_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'Test Minutely Task',
        'This is a test minutely recurring task',
        assignedTo,
        assignedBy,
        assignedByName,
        'medium',
        'pending',
        today,
        'minutely',
        true,
        taskId
      ]
    );
    
    res.json({
      message: 'Test minutely task created successfully',
      parentTaskId: taskId,
      firstInstanceId: instanceResult.insertId
    });
    
  } catch (error) {
    console.error('Error creating test task:', error);
    res.status(500).json({ error: 'Failed to create test task' });
  }
});



// Update task
router.put('/tasks/:id', validateTaskFrequency, async (req, res) => {
  try {
    const { id } = req.params;
    const { 
      title, description, assignedTo, priority, status, dueDate, frequency = 'one_time' 
    } = req.body;

    console.log(`🔄 Updating task ${id}:`, { frequency, status, rawDueDate: dueDate });

    // Format the dueDate for MySQL
    const formattedDueDate = formatDateForMySQL(dueDate);
    
    if (!formattedDueDate) {
      return res.status(400).json({ error: 'Invalid due date format' });
    }

    console.log(`🔄 Updating task ${id} - Formatted dueDate:`, formattedDueDate);

    // Calculate next occurrence for recurring tasks
    let next_occurrence = null;
    if (frequency !== 'one_time') {
      next_occurrence = calculateNextOccurrence(frequency, formattedDueDate);
    }

    await req.companyPool.execute(
      `UPDATE tasks SET 
        title = ?, description = ?, assignedTo = ?, priority = ?, status = ?, 
        dueDate = ?, frequency = ?, next_occurrence = ?, is_recurring = ?
       WHERE id = ?`,
      [
        title, description, assignedTo, priority, status,
        formattedDueDate, frequency, next_occurrence, frequency !== 'one_time',
        id
      ]
    );

    console.log(`✅ Task ${id} updated successfully`);
    res.json({ message: 'Task updated successfully' });
  } catch (error) {
    console.error('❌ Error updating task:', error);
    res.status(500).json({ 
      error: 'Failed to update task: ' + error.message,
      sqlMessage: error.sqlMessage
    });
  }
});


// Delete task
router.delete('/tasks/:id', async (req, res) => {
  try {
    const { id } = req.params;
    console.log(`🗑️ Deleting task: ${id}`);
    
    await req.companyPool.execute('DELETE FROM tasks WHERE id = ?', [id]);
    
    console.log(`✅ Task ${id} deleted successfully`);
    res.json({ message: 'Task deleted successfully' });
  } catch (error) {
    console.error('❌ Error deleting task:', error);
    res.status(500).json({ error: 'Failed to delete task' });
  }
});

// In backend/routes/api.js - ADD THIS NEW ROUTE
// Get all tasks visible to current user (admin sees all, users see their tasks + tasks assigned to them)
router.get('/tasks/user/all-visible', async (req, res) => {
  try {
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`📋 Fetching all visible tasks for user ${currentUserId} (role: ${currentUserRole})`);

    let query = '';
    let params = [];

    if (currentUserRole === 'admin') {
      // Admin can see all tasks
      query = `
        SELECT 
          t.*, 
          u.name as assignedUserName, 
          u2.name as assignedByUserName,
          CASE 
            WHEN t.created_by_user = true THEN 'user_assigned'
            ELSE 'admin_assigned'
          END as task_source,
          CASE 
            WHEN t.assignedTo = ? THEN 'assigned_to_me'
            WHEN t.assignedBy = ? THEN 'assigned_by_me'
            ELSE 'other'
          END as task_relationship
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id 
        ORDER BY t.createdAt DESC
      `;
      params = [currentUserId, currentUserId];
    } else {
      // Regular users can see:
      // 1. Tasks assigned to them (any source)
      // 2. Tasks they assigned to others (user-to-user tasks)
      query = `
        SELECT 
          t.*, 
          u.name as assignedUserName, 
          u2.name as assignedByUserName,
          CASE 
            WHEN t.created_by_user = true THEN 'user_assigned'
            ELSE 'admin_assigned'
          END as task_source,
          CASE 
            WHEN t.assignedTo = ? THEN 'assigned_to_me'
            WHEN t.assignedBy = ? THEN 'assigned_by_me'
            ELSE 'other'
          END as task_relationship
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id 
        WHERE t.assignedTo = ? OR t.assignedBy = ?
        ORDER BY t.createdAt DESC
      `;
      params = [currentUserId, currentUserId, currentUserId, currentUserId];
    }

    const [tasks] = await req.companyPool.execute(query, params);

    console.log(`✅ Found ${tasks.length} visible tasks for user ${currentUserId}`);

    // Add permission flags for each task
    const tasksWithPermissions = tasks.map(task => {
      const isAssignedToMe = task.assignedTo.toString() === currentUserId.toString();
      const isAssignedByMe = task.assignedBy.toString() === currentUserId.toString();
      
      // Determine permissions
      const canUpdate = 
        currentUserRole === 'admin' ||
        isAssignedToMe ||
        (task.created_by_user && isAssignedByMe);
      
      const canComplete = 
        currentUserRole === 'admin' ||
        isAssignedToMe ||
        (task.created_by_user && isAssignedByMe);
      
      const canDelete = currentUserRole === 'admin';
      const canReassign = currentUserRole === 'admin' && task.status !== 'completed';

      return {
        ...task,
        permissions: {
          canUpdate,
          canComplete,
          canDelete,
          canReassign
        }
      };
    });

    res.json({
      success: true,
      tasks: tasksWithPermissions,
      total: tasksWithPermissions.length,
      user: {
        id: currentUserId,
        role: currentUserRole
      }
    });

  } catch (error) {
    console.error('❌ Error fetching visible tasks:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch tasks: ' + error.message
    });
  }
});


// In backend/routes/api.js - ADD THIS SIMPLE ENDPOINT
// Get all tasks for current user - SIMPLE VERSION THAT WORKS
router.get('/tasks/my-all-tasks', async (req, res) => {
  try {
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`📋 Fetching ALL tasks for user ${currentUserId} (role: ${currentUserRole})`);

    // SIMPLE QUERY THAT ALWAYS WORKS
    let query = '';
    let params = [];

    if (currentUserRole === 'admin') {
      // Admin sees everything
      query = `
        SELECT 
          t.*, 
          u.name as assignedUserName, 
          u2.name as assignedByUserName,
          CASE 
            WHEN t.created_by_user = true THEN 'user_assigned'
            ELSE 'admin_assigned'
          END as task_source
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id 
        ORDER BY t.createdAt DESC
      `;
    } else {
      // Regular user sees:
      // 1. Tasks where they are the assignedTo (tasks assigned TO them)
      // 2. Tasks where they are the assignedBy AND created_by_user = true (tasks they assigned to others)
      query = `
        SELECT 
          t.*, 
          u.name as assignedUserName, 
          u2.name as assignedByUserName,
          CASE 
            WHEN t.created_by_user = true THEN 'user_assigned'
            ELSE 'admin_assigned'
          END as task_source,
          CASE 
            WHEN t.assignedTo = ? THEN 'assigned_to_me'
            WHEN t.assignedBy = ? AND t.created_by_user = true THEN 'assigned_by_me'
            ELSE 'other'
          END as task_relationship
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id 
        WHERE t.assignedTo = ? OR (t.assignedBy = ? AND t.created_by_user = true)
        ORDER BY t.createdAt DESC
      `;
      params = [currentUserId, currentUserId, currentUserId, currentUserId];
    }

    console.log('Executing query:', query);
    console.log('With params:', params);

    const [tasks] = await req.companyPool.execute(query, params);

    console.log(`✅ Found ${tasks.length} tasks for user ${currentUserId}`);

    // DEBUG: Log first few tasks to see what we're getting
    if (tasks.length > 0) {
      console.log('Sample task:', {
        id: tasks[0].id,
        title: tasks[0].title,
        assignedTo: tasks[0].assignedTo,
        assignedBy: tasks[0].assignedBy,
        created_by_user: tasks[0].created_by_user,
        task_relationship: tasks[0].task_relationship,
        assignedUserName: tasks[0].assignedUserName,
        assignedByUserName: tasks[0].assignedByUserName
      });
    }

    // Add basic permission flags
    const tasksWithPermissions = tasks.map(task => {
      const isAssignedToMe = task.assignedTo.toString() === currentUserId.toString();
      const isAssignedByMe = task.assignedBy.toString() === currentUserId.toString();
      const isUserTask = task.created_by_user === true;

      return {
        ...task,
        permissions: {
          canUpdate: currentUserRole === 'admin' || isAssignedToMe || (isUserTask && isAssignedByMe),
          canComplete: currentUserRole === 'admin' || isAssignedToMe || (isUserTask && isAssignedByMe),
          canDelete: currentUserRole === 'admin',
          canReassign: currentUserRole === 'admin'
        }
      };
    });

    res.json({
      success: true,
      tasks: tasksWithPermissions,
      total: tasksWithPermissions.length,
      userInfo: {
        id: currentUserId,
        role: currentUserRole,
        name: req.user.name
      }
    });

  } catch (error) {
    console.error('❌ Error in /tasks/my-all-tasks:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch tasks: ' + error.message,
      sqlMessage: error.sqlMessage
    });
  }
});

// ALSO add this debug endpoint to see ALL tasks in the database
router.get('/debug/all-tasks-raw', async (req, res) => {
  try {
    const [tasks] = await req.companyPool.execute(`
      SELECT 
        t.id,
        t.title,
        t.assignedTo,
        t.assignedBy,
        t.created_by_user,
        u.name as assignedUserName,
        u2.name as assignedByUserName
      FROM tasks t 
      LEFT JOIN users u ON t.assignedTo = u.id 
      LEFT JOIN users u2 ON t.assignedBy = u2.id 
      ORDER BY t.id
    `);
    
    res.json({
      success: true,
      totalTasks: tasks.length,
      tasks: tasks
    });
  } catch (error) {
    console.error('Error in debug endpoint:', error);
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});

// In backend/routes/api.js - ADD THIS ROUTE (around line 800 or wherever your other task routes are)
// Get all tasks for current user
router.get('/tasks/my-all-tasks', authenticateToken, async (req, res) => {
  try {
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`📋 Fetching ALL tasks for user ${currentUserId} (role: ${currentUserRole})`);

    let query = '';
    let params = [];

    if (currentUserRole === 'admin') {
      // Admin sees all tasks
      query = `
        SELECT 
          t.*, 
          u.name as assignedUserName, 
          u2.name as assignedByUserName,
          CASE 
            WHEN t.created_by_user = true THEN 'user_assigned'
            ELSE 'admin_assigned'
          END as task_source,
          'admin_view' as task_relationship
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id 
        ORDER BY t.createdAt DESC
      `;
    } else {
      // Regular user sees:
      // 1. Tasks assigned to them
      // 2. Tasks they assigned to others
      query = `
        SELECT 
          t.*, 
          u.name as assignedUserName, 
          u2.name as assignedByUserName,
          CASE 
            WHEN t.created_by_user = true THEN 'user_assigned'
            ELSE 'admin_assigned'
          END as task_source,
          CASE 
            WHEN t.assignedTo = ? THEN 'assigned_to_me'
            WHEN t.assignedBy = ? THEN 'assigned_by_me'
            ELSE 'other'
          END as task_relationship
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id 
        WHERE t.assignedTo = ? OR t.assignedBy = ?
        ORDER BY t.createdAt DESC
      `;
      params = [currentUserId, currentUserId, currentUserId, currentUserId];
    }

    console.log('Query:', query);
    console.log('Params:', params);

    const [tasks] = await req.companyPool.execute(query, params);

    console.log(`✅ Found ${tasks.length} tasks for user ${currentUserId}`);

    // Add permission flags
    const tasksWithPermissions = tasks.map(task => {
      const isAssignedToMe = task.assignedTo.toString() === currentUserId.toString();
      const isAssignedByMe = task.assignedBy.toString() === currentUserId.toString();
      const isUserTask = task.created_by_user === true;

      return {
        ...task,
        permissions: {
          canUpdate: currentUserRole === 'admin' || isAssignedToMe || (isUserTask && isAssignedByMe),
          canComplete: currentUserRole === 'admin' || isAssignedToMe || (isUserTask && isAssignedByMe),
          canDelete: currentUserRole === 'admin',
          canReassign: currentUserRole === 'admin'
        }
      };
    });

    res.json({
      success: true,
      tasks: tasksWithPermissions,
      total: tasksWithPermissions.length,
      userInfo: {
        id: currentUserId,
        role: currentUserRole,
        name: req.user.name
      }
    });

  } catch (error) {
    console.error('❌ Error in /tasks/my-all-tasks:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch tasks',
      details: error.message,
      sqlMessage: error.sqlMessage
    });
  }
});

// Get tasks by frequency
router.get('/tasks/frequency/:frequency', async (req, res) => {
  try {
    const { frequency } = req.params;
    
    if (!frequencyOptions.includes(frequency)) {
      return res.status(400).json({ 
        error: 'Invalid frequency value',
        validOptions: frequencyOptions 
      });
    }
    
    const [tasks] = await req.companyPool.execute(
      `SELECT t.*, u.name as assignedUserName 
       FROM tasks t 
       LEFT JOIN users u ON t.assignedTo = u.id 
       WHERE t.frequency = ? 
       ORDER BY t.dueDate ASC`,
      [frequency]
    );
    
    res.json(tasks);
  } catch (error) {
    console.error('❌ Error fetching tasks by frequency:', error);
    res.status(500).json({ error: 'Failed to fetch tasks by frequency' });
  }
});

// Manual recurring task generation
router.post('/tasks/generate-recurring', async (req, res) => {
  try {
    console.log('🔄 Manually generating recurring tasks...');
    
    // This would trigger the task scheduler
    // For now, return success message
    res.json({ 
      message: 'Recurring task generation triggered',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('❌ Error generating recurring tasks:', error);
    res.status(500).json({ error: 'Failed to generate recurring tasks' });
  }
});

// Debug endpoints for recurring tasks
router.get('/debug/recurring-tasks', async (req, res) => {
  try {
    const [tasks] = await req.companyPool.execute(`
      SELECT 
        id,
        title,
        frequency,
        is_recurring,
        parent_task_id,
        next_occurrence,
        dueDate,
        status,
        assignedTo
      FROM tasks 
      WHERE is_recurring = true
      ORDER BY parent_task_id, id
    `);
    
    res.json({
      totalRecurringTasks: tasks.length,
      tasks: tasks
    });
  } catch (error) {
    console.error('Error fetching recurring tasks:', error);
    res.status(500).json({ error: 'Failed to fetch recurring tasks' });
  }
});

// Force immediate generation for a specific task
router.post('/tasks/:id/force-generate', async (req, res) => {
  try {
    const { id } = req.params;
    
    // Get the task
    const [tasks] = await req.companyPool.execute(
      'SELECT * FROM tasks WHERE id = ?',
      [id]
    );

    if (tasks.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }

    const task = tasks[0];
    
    if (!task.is_recurring || task.frequency === 'one_time') {
      return res.status(400).json({ error: 'Task is not recurring' });
    }

    // Use current date for immediate generation
    const nextDueDate = new Date().toISOString().split('T')[0];
    
    // Create next instance
    const [result] = await req.companyPool.execute(
      `INSERT INTO tasks (
        title, description, assignedTo, assignedBy, assignedByName,
        priority, status, dueDate, frequency, is_recurring, parent_task_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        task.title,
        task.description,
        task.assignedTo,
        task.assignedBy,
        task.assignedByName,
        task.priority,
        'pending',
        nextDueDate,
        task.frequency,
        true,
        task.parent_task_id || task.id
      ]
    );

    // Update parent's next occurrence
    const newNextOccurrence = calculateNextOccurrence(task.frequency, nextDueDate);
    await req.companyPool.execute(
      'UPDATE tasks SET next_occurrence = ? WHERE id = ?',
      [newNextOccurrence, task.id]
    );

    res.json({
      message: 'Task instance generated immediately',
      newTaskId: result.insertId,
      dueDate: nextDueDate,
      nextOccurrence: newNextOccurrence
    });

  } catch (error) {
    console.error('Error forcing task generation:', error);
    res.status(500).json({ error: 'Failed to generate task instance' });
  }
});

// Fix task date to today
router.put('/tasks/:id/fix-date', async (req, res) => {
  try {
    const { id } = req.params;
    const today = new Date().toISOString().split('T')[0];
    
    await req.companyPool.execute(
      'UPDATE tasks SET dueDate = ?, next_occurrence = ? WHERE id = ?',
      [today, today, id]
    );
    
    res.json({ 
      message: 'Task date updated to today',
      taskId: id,
      newDueDate: today
    });
    
  } catch (error) {
    console.error('Error fixing task date:', error);
    res.status(500).json({ error: 'Failed to update task date' });
  }
});

// Test frequency endpoint
router.post('/test-frequency', validateTaskFrequency, (req, res) => {
  const { frequency } = req.body;
  
  res.json({
    message: 'Frequency value is valid',
    frequency: frequency,
    isRecurring: frequency !== 'one_time',
    nextOccurrence: calculateNextOccurrence(frequency)
  });
});


// Add these routes to back/routes/api.js after the existing routes

// User task assignment - get assignable users
router.get('/user-tasks/assignable-users', async (req, res) => {
  try {
    const currentUserId = req.user.id;
    
    console.log('👥 Fetching assignable users for:', currentUserId);

    // Get all active users except the current user
    const [users] = await req.companyPool.execute(`
      SELECT id, user_id, name, email, role, status 
      FROM users 
      WHERE status = 'active' AND id != ?
      ORDER BY name ASC
    `, [currentUserId]);

    console.log(`✅ Found ${users.length} assignable users`);

    res.json({
      success: true,
      users: users
    });

  } catch (error) {
    console.error('❌ Error fetching assignable users:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch assignable users',
      details: error.message 
    });
  }
});

// User task assignment - assign task to another user
router.post('/user-tasks/assign', async (req, res) => {
  try {
    const { title, description, assignedTo, priority = 'medium', dueDate } = req.body;
    const assignedBy = req.user.id;
    const assignedByName = req.user.name;

    console.log('📝 User task assignment request:', {
      title, assignedTo, assignedBy, assignedByName, dueDate
    });

    // Validate required fields
    if (!title || !description || !assignedTo || !dueDate) {
      return res.status(400).json({ 
        success: false,
        error: 'Missing required fields: title, description, assignedTo, dueDate' 
      });
    }

    // Check if assigned user exists and is active
    const [assignedUsers] = await req.companyPool.execute(
      'SELECT id, name FROM users WHERE id = ? AND status = "active"',
      [assignedTo]
    );

    if (assignedUsers.length === 0) {
      return res.status(400).json({ 
        success: false,
        error: 'Invalid user assigned to or user is inactive' 
      });
    }

    const assignedUserName = assignedUsers[0].name;

    // Insert the user-assigned task
    const [result] = await req.companyPool.execute(
      `INSERT INTO tasks (
        title, description, assignedTo, assignedBy, assignedByName,
        priority, status, dueDate, frequency, is_recurring, created_by_user
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title,
        description,
        assignedTo,
        assignedBy,
        assignedByName,
        priority,
        'pending',
        dueDate,
        'one_time',
        false,
        true // Flag to indicate this was created by a user (not admin)
      ]
    );

    console.log(`✅ Task assigned successfully by user ${assignedByName} to ${assignedUserName}`);

    res.status(201).json({
      success: true,
      message: 'Task assigned successfully',
      taskId: result.insertId,
      assignedTo: assignedUserName
    });

  } catch (error) {
    console.error('❌ Error assigning user task:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to assign task',
      details: error.message 
    });
  }
});

// Get tasks assigned by current user
router.get('/user-tasks/assigned-by-me', async (req, res) => {
  try {
    const assignedBy = req.user.id;
    
    console.log(`📋 Fetching tasks assigned by user: ${assignedBy}`);

    // Get tasks assigned by this user
    const [tasks] = await req.companyPool.execute(`
      SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName
      FROM tasks t 
      LEFT JOIN users u ON t.assignedTo = u.id 
      LEFT JOIN users u2 ON t.assignedBy = u2.id 
      WHERE t.assignedBy = ? AND t.created_by_user = true
      ORDER BY t.createdAt DESC
    `, [assignedBy]);

    console.log(`✅ Found ${tasks.length} tasks assigned by user`);

    res.json({
      success: true,
      tasks: tasks
    });

  } catch (error) {
    console.error('❌ Error fetching user-assigned tasks:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch assigned tasks',
      details: error.message 
    });
  }
});

// Get tasks assigned to current user by other users
// router.get('/user-tasks/assigned-to-me', async (req, res) => {
//   try {
//     const assignedTo = req.user.id;
    
//     console.log(`📋 Fetching tasks assigned to user: ${assignedTo}`);

//     // Get tasks assigned to this user by other users (not admin/system)
//     const [tasks] = await req.companyPool.execute(`
//       SELECT t.*, u.name as assignedUserName, u2.name as assignedByUserName
//       FROM tasks t 
//       LEFT JOIN users u ON t.assignedTo = u.id 
//       LEFT JOIN users u2 ON t.assignedBy = u2.id 
//       WHERE t.assignedTo = ? AND t.created_by_user = true
//       ORDER BY t.createdAt DESC
//     `, [assignedTo]);

//     console.log(`✅ Found ${tasks.length} tasks assigned to user by other users`);

//     res.json({
//       success: true,
//       tasks: tasks
//     });

//   } catch (error) {
//     console.error('❌ Error fetching tasks assigned to user:', error);
//     res.status(500).json({ 
//       success: false,
//       error: 'Failed to fetch assigned tasks',
//       details: error.message 
//     });
//   }
// });

// Get all users
// Get all users - FIXED: Remove status filter to show ALL users
router.get('/users', async (req, res) => {
  try {
    console.log('📋 Fetching ALL users (active + inactive)...');
    
    const [users] = await req.companyPool.execute(`
      SELECT id, user_id, name, email, mobile, role, status, permissions,
             profile_photo_url, pan_card_url, aadhar_card_url,
             pan_card_number, aadhar_card_number, documents_updated_at,
             createdAt 
      FROM users 
      ORDER BY name ASC
    `);
    
    console.log(`✅ Found ${users.length} total users (active + inactive)`);
    
    // Log the status breakdown for debugging
    const activeUsers = users.filter(u => u.status === 'active').length;
    const inactiveUsers = users.filter(u => u.status === 'inactive').length;
    console.log(`📊 Status breakdown: ${activeUsers} active, ${inactiveUsers} inactive`);
    
    res.json(users);
  } catch (error) {
    console.error('❌ Error fetching users:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// Get user by ID
router.get('/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    console.log(`📋 Fetching user: ${id}`);
    
    const [users] = await req.companyPool.execute(
      `SELECT id, user_id, name, email, mobile, role, status, permissions,
              profile_photo_url, pan_card_url, aadhar_card_url,
              pan_card_number, aadhar_card_number, documents_updated_at,
              createdAt 
       FROM users WHERE id = ?`,
      [id]
    );
    
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    res.json(users[0]);
  } catch (error) {
    console.error('❌ Error fetching user:', error);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});




// Update user status
router.put('/users/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    console.log(`🔄 Updating user ${id} status to: ${status}`);

    if (!status || !['active', 'inactive'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status value. Must be "active" or "inactive"' });
    }

    // First, check if user exists
    const [users] = await req.companyPool.execute(
      'SELECT id, name FROM users WHERE id = ?',
      [id]
    );

    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = users[0];
    console.log(`📋 Updating user: ${user.name} (ID: ${user.id})`);

    // Update user status in database
    await req.companyPool.execute(
      'UPDATE users SET status = ?, updatedAt = NOW() WHERE id = ?',
      [status, id]
    );

    console.log(`✅ User ${user.name} status updated to: ${status}`);
    res.json({ 
      message: 'User status updated successfully',
      userId: id,
      userName: user.name,
      newStatus: status
    });
  } catch (error) {
    console.error('❌ Error updating user status:', error);
    res.status(500).json({ 
      error: 'Failed to update user status: ' + error.message,
      sqlMessage: error.sqlMessage,
      code: error.code
    });
  }
});


// Update user permissions
router.put('/users/:id/permissions', async (req, res) => {
  try {
    const { id } = req.params;
    const { permissions } = req.body;
    
    console.log(`🔐 Updating permissions for user: ${id}`, permissions);
    
    await req.companyPool.execute(
      'UPDATE users SET permissions = ? WHERE id = ?',
      [JSON.stringify(permissions), id]
    );
    
    console.log(`✅ Permissions updated for user: ${id}`);
    res.json({ message: 'Permissions updated successfully' });
  } catch (error) {
    console.error('❌ Error updating permissions:', error);
    res.status(500).json({ error: 'Failed to update permissions' });
  }
});

// ============= MIS ENTRY CRUD OPERATIONS =============

// GET single MIS entry by ID - FIXED VERSION
router.get('/mis-entries/:id', async (req, res) => {
  try {
    const { id } = req.params;
    console.log(`📋 Fetching MIS entry by ID: ${id}`);

    const [entries] = await req.companyPool.execute(
      `SELECT * FROM mis_entries WHERE id = ?`,
      [id]
    );

    if (entries.length === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'MIS entry not found' 
      });
    }

    const entry = entries[0];

    // Parse JSON fields
    const parsedEntry = {
      ...entry,
      clientNames: parseJSONField(entry.clientNames),
      serviceTypes: parseJSONField(entry.serviceTypes),
      workDescriptions: parseJSONField(entry.workDescriptions),
      durations: parseJSONField(entry.durations),
      hoursWorked: parseFloat(entry.hoursWorked) || 0
    };

    console.log(`✅ Found MIS entry: ${entry.id}`);
    console.log(`👤 Entry owner: ${entry.userId}, Current user: ${req.user?.id}, Is admin: ${req.user?.role === 'admin'}`);
    
    res.json({
      success: true,
      entry: parsedEntry,
      permissions: {
        canEdit: req.user?.role === 'admin' || entry.userId.toString() === req.user?.id.toString(),
        canDelete: req.user?.role === 'admin' || entry.userId.toString() === req.user?.id.toString()
      }
    });

  } catch (error) {
    console.error('❌ Error fetching MIS entry:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch MIS entry',
      details: error.message 
    });
  }
});
// UPDATE MIS entry - FIXED VERSION
router.put('/mis-entries/:id', async (req, res) => {
  let connection;
  try {
    const { id } = req.params;
    const { 
      userId, 
      userName, 
      date, 
      services, 
      description, 
      achievements, 
      challenges, 
      hoursWorked,
      clientNames,
      serviceTypes,
      workDescriptions,
      durations,
      metadata
    } = req.body;

    console.log(`📝 Updating MIS entry: ${id}`);
    console.log(`👤 Request user ID: ${userId}, Request user role: ${req.user?.role}`);

    // Validate required fields
    if (!userId || !date) {
      return res.status(400).json({ 
        success: false,
        error: 'Missing required fields: userId, date' 
      });
    }

    // Check if entry exists
    const [existingEntries] = await req.companyPool.execute(
      'SELECT * FROM mis_entries WHERE id = ?',
      [id]
    );

    if (existingEntries.length === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'MIS entry not found' 
      });
    }

    const existingEntry = existingEntries[0];
    console.log(`📋 Existing entry userId: ${existingEntry.userId}, type: ${typeof existingEntry.userId}`);
    console.log(`📋 Request userId: ${userId}, type: ${typeof userId}`);
    console.log(`👤 Current user role: ${req.user?.role}, user id: ${req.user?.id}`);

    // FIX: Check permission - Convert both to strings for comparison
    // Allow if:
    // 1. User is admin
    // 2. User owns the entry (convert both to strings to handle type mismatch)
    const isAdmin = req.user && req.user.role === 'admin';
    const isOwner = existingEntry.userId.toString() === userId.toString();
    
    if (!isAdmin && !isOwner) {
      console.log(`❌ Permission denied: User ${userId} (${typeof userId}) is not owner of entry ${existingEntry.userId} (${typeof existingEntry.userId}) and is not admin`);
      return res.status(403).json({ 
        success: false,
        error: 'You do not have permission to edit this entry' 
      });
    }

    console.log(`✅ Permission granted: ${isAdmin ? 'Admin' : 'Owner'}`);

    // Start transaction
    connection = await req.companyPool.getConnection();
    await connection.beginTransaction();

    // Prepare update data
    const updateFields = [];
    const updateValues = [];

    // Only update fields that are provided
    if (services !== undefined) {
      updateFields.push('services = ?');
      updateValues.push(services);
    }

    if (description !== undefined) {
      updateFields.push('description = ?');
      updateValues.push(description);
    }

    if (achievements !== undefined) {
      updateFields.push('achievements = ?');
      updateValues.push(achievements);
    }

    if (challenges !== undefined) {
      updateFields.push('challenges = ?');
      updateValues.push(challenges);
    }

    if (hoursWorked !== undefined) {
      updateFields.push('hoursWorked = ?');
      updateValues.push(hoursWorked);
    }

    if (clientNames !== undefined) {
      updateFields.push('clientNames = ?');
      updateValues.push(JSON.stringify(clientNames));
    }

    if (serviceTypes !== undefined) {
      updateFields.push('serviceTypes = ?');
      updateValues.push(JSON.stringify(serviceTypes));
    }

    if (workDescriptions !== undefined) {
      updateFields.push('workDescriptions = ?');
      updateValues.push(JSON.stringify(workDescriptions));
    }

    if (durations !== undefined) {
      updateFields.push('durations = ?');
      updateValues.push(JSON.stringify(durations));
    }

    if (metadata !== undefined) {
      updateFields.push('metadata = ?');
      updateValues.push(metadata);
    }

    // Always update the updatedAt timestamp
    updateFields.push('updatedAt = NOW()');

    // Add the ID as the last parameter
    updateValues.push(id);

    // Execute the update query
    const query = `UPDATE mis_entries SET ${updateFields.join(', ')} WHERE id = ?`;
    
    await connection.execute(query, updateValues);
    
    await connection.commit();

    console.log(`✅ MIS entry ${id} updated successfully`);

    // Fetch the updated entry
    const [updatedEntries] = await req.companyPool.execute(
      'SELECT * FROM mis_entries WHERE id = ?',
      [id]
    );

    const updatedEntry = updatedEntries[0];

    // Parse JSON fields for response
    const parsedEntry = {
      ...updatedEntry,
      clientNames: parseJSONField(updatedEntry.clientNames),
      serviceTypes: parseJSONField(updatedEntry.serviceTypes),
      workDescriptions: parseJSONField(updatedEntry.workDescriptions),
      durations: parseJSONField(updatedEntry.durations),
      hoursWorked: parseFloat(updatedEntry.hoursWorked) || 0
    };

    res.json({
      success: true,
      message: 'MIS entry updated successfully',
      entry: parsedEntry
    });

  } catch (error) {
    if (connection) {
      await connection.rollback();
    }
    console.error('❌ Error updating MIS entry:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to update MIS entry',
      details: error.message 
    });
  } finally {
    if (connection) {
      connection.release();
    }
  }
});

// DELETE MIS entry - FIXED VERSION
router.delete('/mis-entries/:id', async (req, res) => {
  let connection;
  try {
    const { id } = req.params;
    const currentUserId = req.user.id;
    const isAdmin = req.user.role === 'admin';

    console.log(`🗑️ Deleting MIS entry: ${id} by user: ${currentUserId} (Admin: ${isAdmin})`);

    // Start transaction
    connection = await req.companyPool.getConnection();
    await connection.beginTransaction();

    // Check if entry exists and get its userId
    const [entries] = await connection.execute(
      'SELECT * FROM mis_entries WHERE id = ?',
      [id]
    );

    if (entries.length === 0) {
      await connection.rollback();
      return res.status(404).json({ 
        success: false,
        error: 'MIS entry not found' 
      });
    }

    const entry = entries[0];
    console.log(`📋 Entry userId: ${entry.userId}, type: ${typeof entry.userId}`);
    console.log(`📋 Current userId: ${currentUserId}, type: ${typeof currentUserId}`);

    // Permission check: User can only delete their own entries
    // Admins can delete any entry
    const isOwner = entry.userId.toString() === currentUserId.toString();

    if (!isAdmin && !isOwner) {
      await connection.rollback();
      console.log(`❌ Permission denied: User ${currentUserId} is not owner of entry ${entry.userId} and is not admin`);
      return res.status(403).json({ 
        success: false,
        error: 'You do not have permission to delete this entry' 
      });
    }

    // Delete the entry
    await connection.execute(
      'DELETE FROM mis_entries WHERE id = ?',
      [id]
    );

    await connection.commit();

    console.log(`✅ MIS entry ${id} deleted successfully by user ${currentUserId}`);

    res.json({
      success: true,
      message: 'MIS entry deleted successfully',
      deletedId: id,
      deletedBy: {
        userId: currentUserId,
        userName: req.user.name,
        role: req.user.role
      }
    });

  } catch (error) {
    if (connection) {
      await connection.rollback();
    }
    console.error('❌ Error deleting MIS entry:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to delete MIS entry',
      details: error.message 
    });
  } finally {
    if (connection) {
      connection.release();
    }
  }
});



// BULK DELETE MIS entries (admin only)
router.delete('/mis-entries/bulk', async (req, res) => {
  let connection;
  try {
    const { entryIds } = req.body;
    const currentUserId = req.user.id;
    const isAdmin = req.user.role === 'admin';

    if (!isAdmin) {
      return res.status(403).json({
        success: false,
        error: 'Only administrators can perform bulk delete operations'
      });
    }

    if (!entryIds || !Array.isArray(entryIds) || entryIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Please provide an array of entry IDs to delete'
      });
    }

    console.log(`🗑️ Bulk deleting ${entryIds.length} MIS entries by admin: ${currentUserId}`);

    connection = await req.companyPool.getConnection();
    await connection.beginTransaction();

    // Create placeholders for the IN clause
    const placeholders = entryIds.map(() => '?').join(',');
    
    // Delete the entries
    const [result] = await connection.execute(
      `DELETE FROM mis_entries WHERE id IN (${placeholders})`,
      entryIds
    );

    await connection.commit();

    console.log(`✅ Deleted ${result.affectedRows} MIS entries`);

    res.json({
      success: true,
      message: `Successfully deleted ${result.affectedRows} MIS entries`,
      deletedCount: result.affectedRows,
      deletedIds: entryIds
    });

  } catch (error) {
    if (connection) {
      await connection.rollback();
    }
    console.error('❌ Error bulk deleting MIS entries:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to delete MIS entries',
      details: error.message 
    });
  } finally {
    if (connection) {
      connection.release();
    }
  }
});

// GET MIS entries with filters
router.get('/mis-entries/filter', async (req, res) => {
  try {
    const { 
      startDate, 
      endDate, 
      userId, 
      userName,
      limit = 100,
      offset = 0 
    } = req.query;

    console.log('🔍 Filtering MIS entries with:', { startDate, endDate, userId, userName });

    let query = 'SELECT * FROM mis_entries WHERE 1=1';
    const params = [];

    if (startDate) {
      query += ' AND date >= ?';
      params.push(startDate);
    }

    if (endDate) {
      query += ' AND date <= ?';
      params.push(endDate);
    }

    if (userId) {
      query += ' AND userId = ?';
      params.push(userId);
    }

    if (userName) {
      query += ' AND userName LIKE ?';
      params.push(`%${userName}%`);
    }

    query += ' ORDER BY date DESC, createdAt DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), parseInt(offset));

    const [entries] = await req.companyPool.execute(query, params);

    // Get total count for pagination
    let countQuery = 'SELECT COUNT(*) as total FROM mis_entries WHERE 1=1';
    const countParams = [];

    if (startDate) {
      countQuery += ' AND date >= ?';
      countParams.push(startDate);
    }

    if (endDate) {
      countQuery += ' AND date <= ?';
      countParams.push(endDate);
    }

    if (userId) {
      countQuery += ' AND userId = ?';
      countParams.push(userId);
    }

    if (userName) {
      countQuery += ' AND userName LIKE ?';
      countParams.push(`%${userName}%`);
    }

    const [countResult] = await req.companyPool.execute(countQuery, countParams);
    const total = countResult[0].total;

    // Parse JSON fields for each entry
    const parsedEntries = entries.map(entry => ({
      ...entry,
      clientNames: parseJSONField(entry.clientNames),
      serviceTypes: parseJSONField(entry.serviceTypes),
      workDescriptions: parseJSONField(entry.workDescriptions),
      durations: parseJSONField(entry.durations),
      hoursWorked: parseFloat(entry.hoursWorked) || 0
    }));

    res.json({
      success: true,
      entries: parsedEntries,
      pagination: {
        total,
        limit: parseInt(limit),
        offset: parseInt(offset),
        returned: parsedEntries.length
      }
    });

  } catch (error) {
    console.error('❌ Error filtering MIS entries:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to filter MIS entries',
      details: error.message 
    });
  }
});

// GET MIS entries statistics
router.get('/mis-entries/statistics', async (req, res) => {
  try {
    const { period = 'month' } = req.query;

    console.log(`📊 Fetching MIS statistics for period: ${period}`);

    let dateFilter = '';
    switch (period) {
      case 'day':
        dateFilter = 'AND date = CURDATE()';
        break;
      case 'week':
        dateFilter = 'AND date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)';
        break;
      case 'month':
        dateFilter = 'AND date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)';
        break;
      case 'year':
        dateFilter = 'AND date >= DATE_SUB(CURDATE(), INTERVAL 365 DAY)';
        break;
      default:
        dateFilter = '';
    }

    // Get total entries and hours
    const [totals] = await req.companyPool.execute(`
      SELECT 
        COUNT(*) as total_entries,
        SUM(hoursWorked) as total_hours,
        AVG(hoursWorked) as avg_hours,
        COUNT(DISTINCT userId) as unique_users,
        COUNT(DISTINCT DATE(date)) as active_days
      FROM mis_entries 
      WHERE 1=1 ${dateFilter}
    `);

    // Get top clients
    const [topClients] = await req.companyPool.execute(`
      SELECT 
        JSON_EXTRACT(clientNames, '$[0]') as client_name,
        COUNT(*) as entry_count,
        SUM(hoursWorked) as total_hours
      FROM mis_entries 
      WHERE clientNames IS NOT NULL ${dateFilter}
      GROUP BY client_name
      ORDER BY total_hours DESC
      LIMIT 10
    `);

    // Get top services
    const [topServices] = await req.companyPool.execute(`
      SELECT 
        JSON_EXTRACT(serviceTypes, '$[0]') as service_name,
        COUNT(*) as entry_count,
        SUM(hoursWorked) as total_hours
      FROM mis_entries 
      WHERE serviceTypes IS NOT NULL ${dateFilter}
      GROUP BY service_name
      ORDER BY total_hours DESC
      LIMIT 10
    `);

    // Get daily breakdown
    const [dailyBreakdown] = await req.companyPool.execute(`
      SELECT 
        DATE(date) as work_date,
        COUNT(*) as entries,
        SUM(hoursWorked) as hours
      FROM mis_entries 
      WHERE 1=1 ${dateFilter}
      GROUP BY DATE(date)
      ORDER BY work_date DESC
      LIMIT 30
    `);

    // Get user breakdown
    const [userBreakdown] = await req.companyPool.execute(`
      SELECT 
        userId,
        userName,
        COUNT(*) as entries,
        SUM(hoursWorked) as hours
      FROM mis_entries 
      WHERE 1=1 ${dateFilter}
      GROUP BY userId, userName
      ORDER BY hours DESC
      LIMIT 20
    `);

    const statistics = {
      period,
      totals: {
        totalEntries: parseInt(totals[0]?.total_entries || 0),
        totalHours: parseFloat(totals[0]?.total_hours || 0).toFixed(2),
        averageHours: parseFloat(totals[0]?.avg_hours || 0).toFixed(2),
        uniqueUsers: parseInt(totals[0]?.unique_users || 0),
        activeDays: parseInt(totals[0]?.active_days || 0)
      },
      topClients: topClients.map(client => ({
        name: client.client_name,
        count: parseInt(client.entry_count),
        hours: parseFloat(client.total_hours || 0).toFixed(2)
      })),
      topServices: topServices.map(service => ({
        name: service.service_name,
        count: parseInt(service.entry_count),
        hours: parseFloat(service.total_hours || 0).toFixed(2)
      })),
      dailyBreakdown: dailyBreakdown.map(day => ({
        date: day.work_date,
        entries: parseInt(day.entries),
        hours: parseFloat(day.hours).toFixed(2)
      })),
      userBreakdown: userBreakdown.map(user => ({
        userId: user.userId,
        userName: user.userName,
        entries: parseInt(user.entries),
        hours: parseFloat(user.hours).toFixed(2)
      }))
    };

    res.json({
      success: true,
      statistics,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error fetching MIS statistics:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch MIS statistics',
      details: error.message 
    });
  }
});

// Helper function to parse JSON fields (add this to your api.js if not already present)
function parseJSONField(field) {
  if (!field) return [];
  try {
    if (typeof field === 'string') {
      const parsed = JSON.parse(field);
      if (typeof parsed === 'string') {
        try {
          return JSON.parse(parsed);
        } catch (e) {
          return parsed.split(',').map(item => item.trim());
        }
      }
      return parsed;
    }
    return field;
  } catch (error) {
    console.error('Error parsing JSON field:', field, error);
    return [];
  }
}



// MIS endpoints
router.get('/mis-entries', async (req, res) => {
  try {
    const [entries] = await req.companyPool.execute(`
      SELECT * FROM mis_entries ORDER BY date DESC
    `);
    res.json(entries);
  } catch (error) {
    console.error('Error fetching MIS entries:', error);
    res.status(500).json({ error: 'Failed to fetch MIS entries' });
  }
});

router.get('/mis-entries/user/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const [entries] = await req.companyPool.execute(
      'SELECT * FROM mis_entries WHERE userId = ? ORDER BY date DESC',
      [userId]
    );
    res.json(entries);
  } catch (error) {
    console.error('Error fetching user MIS entries:', error);
    res.status(500).json({ error: 'Failed to fetch user MIS entries' });
  }
});

router.post('/mis-entries', async (req, res) => {
  try {
    const { userId, userName, date, services, description, achievements, challenges, hoursWorked, clientNames, serviceTypes, workDescriptions, durations } = req.body;
    
    const [result] = await req.companyPool.execute(
      `INSERT INTO mis_entries 
       (userId, userName, date, services, description, achievements, challenges, hoursWorked, clientNames, serviceTypes, workDescriptions, durations) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, userName, date, services, description, achievements, challenges, hoursWorked, 
       JSON.stringify(clientNames), JSON.stringify(serviceTypes), JSON.stringify(workDescriptions), JSON.stringify(durations)]
    );
    
    res.json({ id: result.insertId, message: 'MIS entry created successfully' });
  } catch (error) {
    console.error('Error creating MIS entry:', error);
    res.status(500).json({ error: 'Failed to create MIS entry' });
  }
});

// Leave endpoints
router.get('/leave-entries', async (req, res) => {
  try {
    const [entries] = await req.companyPool.execute(`
      SELECT * FROM leave_entries ORDER BY createdAt DESC
    `);
    res.json(entries);
  } catch (error) {
    console.error('Error fetching leave entries:', error);
    res.status(500).json({ error: 'Failed to fetch leave entries' });
  }
});

router.get('/leave-entries/user/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const [entries] = await req.companyPool.execute(
      'SELECT * FROM leave_entries WHERE userId = ? ORDER BY createdAt DESC',
      [userId]
    );
    res.json(entries);
  } catch (error) {
    console.error('Error fetching user leave entries:', error);
    res.status(500).json({ error: 'Failed to fetch user leave entries' });
  }
});

router.post('/leave-entries', async (req, res) => {
  try {
    const { userId, userName, leaveType, startDate, endDate, reason, leaveDays, status = 'pending' } = req.body;
    
    const [result] = await req.companyPool.execute(
      `INSERT INTO leave_entries 
       (userId, userName, leaveType, startDate, endDate, reason, leaveDays, status) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, userName, leaveType, startDate, endDate, reason, leaveDays, status]
    );
    
    res.json({ id: result.insertId, message: 'Leave entry created successfully' });
  } catch (error) {
    console.error('Error creating leave entry:', error);
    res.status(500).json({ error: 'Failed to create leave entry' });
  }
});

router.put('/leave-entries/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, approvedBy, comments } = req.body;
    
    await req.companyPool.execute(
      'UPDATE leave_entries SET status = ?, approvedBy = ?, approvedAt = CURRENT_TIMESTAMP, comments = ? WHERE id = ?',
      [status, approvedBy, comments, id]
    );
    
    res.json({ message: 'Leave status updated successfully' });
  } catch (error) {
    console.error('Error updating leave status:', error);
    res.status(500).json({ error: 'Failed to update leave status' });
  }
});
router.get('/tasks/me', async (req, res) => {
  try {
    const currentUserId = req.user.id;
    const currentUserRole = req.user.role;

    console.log(`📋 Fetching tasks for current user: ${currentUserId}`);

    // Get tasks where user is either:
    // 1. Assigned to the task
    // 2. Created the task (user-to-user assignment)
    const query = `
      SELECT t.*, 
             u.name as assignedUserName, 
             u2.name as assignedByUserName,
             CASE 
               WHEN t.assignedTo = ? THEN 'assigned_to_me'
               WHEN t.assignedBy = ? THEN 'assigned_by_me'
               ELSE 'other'
             END as task_relationship
      FROM tasks t 
      LEFT JOIN users u ON t.assignedTo = u.id 
      LEFT JOIN users u2 ON t.assignedBy = u2.id 
      WHERE t.assignedTo = ? OR t.assignedBy = ?
      ORDER BY 
        CASE 
          WHEN t.status = 'pending' THEN 1
          WHEN t.status = 'in-progress' THEN 2
          WHEN t.status = 'completed' THEN 3
        END,
        t.dueDate ASC
    `;

    const [tasks] = await req.companyPool.execute(query, [
      currentUserId, currentUserId, currentUserId, currentUserId
    ]);

    console.log(`✅ Found ${tasks.length} tasks related to user ${currentUserId}`);

    // Add permission flags for each task
    const tasksWithPermissions = tasks.map(task => {
      const canUpdate = 
        currentUserRole === 'admin' ||
        task.assignedTo.toString() === currentUserId.toString() ||
        (task.created_by_user && task.assignedBy.toString() === currentUserId.toString());
      
      const canComplete = 
        currentUserRole === 'admin' ||
        task.assignedTo.toString() === currentUserId.toString();

      return {
        ...task,
        permissions: {
          canUpdate: canUpdate,
          canComplete: canComplete,
          canDelete: currentUserRole === 'admin',
          canReassign: currentUserRole === 'admin' && task.status !== 'completed'
        }
      };
    });

    res.json({
      success: true,
      tasks: tasksWithPermissions,
      total: tasksWithPermissions.length
    });

  } catch (error) {
    console.error('❌ Error fetching user tasks:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch user tasks: ' + error.message
    });
  }
});

export default router;

import express from 'express';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';

const router = express.Router();

// Apply middleware
router.use(switchCompanyDatabase);
router.use(authenticateToken);

// Get reassignment history for a task
router.get('/tasks/:taskId/reassignment-history', async (req, res) => {
  try {
    const { taskId } = req.params;
    
    const [history] = await req.companyPool.execute(`
      SELECT 
        rh.*,
        u1.name as reassigned_by_name,
        u2.name as old_assignee_name,
        u3.name as new_assignee_name
      FROM task_reassignment_history rh
      LEFT JOIN users u1 ON rh.reassigned_by = u1.id
      LEFT JOIN users u2 ON rh.old_assignee = u2.id
      LEFT JOIN users u3 ON rh.new_assignee = u3.id
      WHERE rh.task_id = ?
      ORDER BY rh.reassigned_at DESC
    `, [taskId]);
    
    res.json({
      success: true,
      data: history,
      total: history.length
    });
  } catch (error) {
    console.error('❌ Error fetching reassignment history:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch reassignment history'
    });
  }
});

// Get reassignment history for current user
router.get('/my-reassignments', async (req, res) => {
  try {
    const userId = req.user.id;
    
    const [reassignments] = await req.companyPool.execute(`
      SELECT 
        rh.*,
        t.title as task_title,
        t.description as task_description,
        u1.name as reassigned_by_name,
        u2.name as old_assignee_name,
        u3.name as new_assignee_name
      FROM task_reassignment_history rh
      LEFT JOIN tasks t ON rh.task_id = t.id
      LEFT JOIN users u1 ON rh.reassigned_by = u1.id
      LEFT JOIN users u2 ON rh.old_assignee = u2.id
      LEFT JOIN users u3 ON rh.new_assignee = u3.id
      WHERE rh.old_assignee = ? OR rh.new_assignee = ?
      ORDER BY rh.reassigned_at DESC
    `, [userId, userId]);
    
    res.json({
      success: true,
      data: reassignments,
      total: reassignments.length
    });
  } catch (error) {
    console.error('❌ Error fetching user reassignments:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch reassignment history'
    });
  }
});

// Reassign task - CORRECTED PERMISSION LOGIC
router.post('/tasks/:taskId/reassign', async (req, res) => {
  let connection;
  try {
    const { taskId } = req.params;
    const { newAssigneeId, reason } = req.body;
    const reassignedBy = req.user.id;
    const userRole = req.user.role;

    console.log('🔄 Reassigning task:', { 
      taskId, 
      newAssigneeId, 
      reason, 
      reassignedBy, 
      userRole 
    });

    // Validate input
    if (!newAssigneeId) {
      return res.status(400).json({
        success: false,
        error: 'New assignee ID is required'
      });
    }

    if (!reason || reason.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Reason for reassignment is required'
      });
    }

    // Get the current task
    const [tasks] = await req.companyPool.execute(
      'SELECT * FROM tasks WHERE id = ?',
      [taskId]
    );

    if (tasks.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Task not found'
      });
    }

    const task = tasks[0];

    // DEBUG: Log task and user info
    console.log('🔍 Task details:', {
      taskId: task.id,
      assignedTo: task.assignedTo,
      assignedByName: task.assignedByName,
      reassignedBy: reassignedBy,
      userRole: userRole
    });

    // Check if new assignee is the same as current assignee
    if (task.assignedTo.toString() === newAssigneeId.toString()) {
      return res.status(400).json({
        success: false,
        error: 'Cannot reassign task to the same user'
      });
    }

    // PERMISSION CHECK - FIXED LOGIC
    let canReassign = false;
    
    if (userRole === 'admin') {
      // Admin can reassign any task
      canReassign = true;
      console.log('✅ Admin permission granted');
    } else if (task.assignedTo.toString() === reassignedBy.toString()) {
      // Regular user can reassign tasks assigned to them
      canReassign = true;
      console.log('✅ User owns this task, permission granted');
    } else if (task.created_by_user && task.assignedBy.toString() === reassignedBy.toString()) {
      // User created this task and assigned it to someone else (user-to-user assignment)
      canReassign = true;
      console.log('✅ User created this task, permission granted');
    }
    
    if (!canReassign) {
      console.log('❌ Permission denied:', {
        userRole,
        taskAssignedTo: task.assignedTo,
        reassignedBy,
        createdByUser: task.created_by_user,
        taskAssignedBy: task.assignedBy
      });
      
      return res.status(403).json({
        success: false,
        error: 'You do not have permission to reassign this task. Only admins, task owners, or task creators can reassign tasks.'
      });
    }

    // Check if new assignee exists and is active
    const [newAssignee] = await req.companyPool.execute(
      'SELECT id, name, status FROM users WHERE id = ?',
      [newAssigneeId]
    );

    if (newAssignee.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'New assignee not found'
      });
    }

    if (newAssignee[0].status !== 'active') {
      return res.status(400).json({
        success: false,
        error: 'New assignee account is not active'
      });
    }

    // Get current user (reassigner) info
    const [currentUser] = await req.companyPool.execute(
      'SELECT name, role FROM users WHERE id = ?',
      [reassignedBy]
    );

    const reassignedByName = currentUser.length > 0 ? currentUser[0].name : 'Unknown';

    // Start transaction
    connection = await req.companyPool.getConnection();
    await connection.beginTransaction();

    try {
      // Get old assignee name
      const [oldAssignee] = await connection.execute(
        'SELECT name FROM users WHERE id = ?',
        [task.assignedTo]
      );

      const oldAssigneeName = oldAssignee.length > 0 ? oldAssignee[0].name : 'Unknown';
      const newAssigneeName = newAssignee[0].name;

      // Record in reassignment history
      const [historyResult] = await connection.execute(
        `INSERT INTO task_reassignment_history 
         (task_id, old_assignee, old_assignee_name, new_assignee, new_assignee_name, 
          reassigned_by, reassigned_by_name, reason) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          taskId,
          task.assignedTo,
          oldAssigneeName,
          newAssigneeId,
          newAssigneeName,
          reassignedBy,
          reassignedByName,
          reason.trim()
        ]
      );

      // Update the task with new assignee
      await connection.execute(
        'UPDATE tasks SET assignedTo = ? WHERE id = ?',
        [newAssigneeId, taskId]
      );

      await connection.commit();

      console.log('✅ Task reassigned successfully:', {
        taskId,
        from: oldAssigneeName,
        to: newAssigneeName,
        by: reassignedByName,
        historyId: historyResult.insertId
      });

      // Get updated task info
      const [updatedTasks] = await connection.execute(
        'SELECT * FROM tasks WHERE id = ?',
        [taskId]
      );

      const updatedTask = updatedTasks[0] || task;

      res.json({
        success: true,
        message: 'Task reassigned successfully',
        data: {
          task: {
            id: taskId,
            title: updatedTask.title,
            description: updatedTask.description,
            assignedTo: newAssigneeId,
            assignedToName: newAssigneeName,
            status: updatedTask.status
          },
          reassignment: {
            oldAssignee: task.assignedTo,
            oldAssigneeName: oldAssigneeName,
            newAssignee: newAssigneeId,
            newAssigneeName: newAssigneeName,
            reason: reason.trim(),
            reassignedBy: reassignedBy,
            reassignedByName: reassignedByName,
            reassignedAt: new Date().toISOString(),
            historyId: historyResult.insertId
          }
        }
      });

    } catch (error) {
      await connection.rollback();
      console.error('❌ Transaction error:', error);
      throw error;
    } finally {
      if (connection) connection.release();
    }

  } catch (error) {
    console.error('❌ Error reassigning task:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to reassign task: ' + error.message,
      details: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  } finally {
    if (connection) connection.release();
  }
});

// Get tasks available for reassignment - FIXED LOGIC
router.get('/tasks/available-for-reassignment', async (req, res) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;
    
    console.log('📋 Fetching tasks available for reassignment for user:', { userId, userRole });
    
    let query = '';
    let params = [];
    
    if (userRole === 'admin') {
      // Admin can see all pending/in-progress tasks (including user-created ones)
      query = `
        SELECT 
          t.*,
          u.name as assignedUserName,
          u2.name as assignedByUserName
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id
        WHERE t.status IN ('pending', 'in-progress')
        ORDER BY t.dueDate ASC
      `;
    } else {
      // Regular users can see:
      // 1. Tasks assigned to them (pending/in-progress)
      // 2. Tasks they created and assigned to others (user-to-user tasks)
      query = `
        SELECT 
          t.*,
          u.name as assignedUserName,
          u2.name as assignedByUserName
        FROM tasks t 
        LEFT JOIN users u ON t.assignedTo = u.id 
        LEFT JOIN users u2 ON t.assignedBy = u2.id
        WHERE (
          (t.assignedTo = ? AND t.status IN ('pending', 'in-progress')) OR
          (t.created_by_user = true AND t.assignedBy = ? AND t.status IN ('pending', 'in-progress'))
        )
        ORDER BY t.dueDate ASC
      `;
      params = [userId, userId];
    }
    
    const [tasks] = await req.companyPool.execute(query, params);
    
    console.log(`✅ Found ${tasks.length} tasks available for reassignment`);
    
    // Add debug info
    tasks.forEach((task, index) => {
      console.log(`   Task ${index + 1}:`, {
        id: task.id,
        title: task.title,
        assignedTo: task.assignedTo,
        assignedBy: task.assignedBy,
        created_by_user: task.created_by_user,
        status: task.status
      });
    });
    
    res.json({
      success: true,
      data: tasks,
      total: tasks.length,
      debug: {
        userId,
        userRole,
        queryUsed: query.substring(0, 100) + '...'
      }
    });
  } catch (error) {
    console.error('❌ Error fetching tasks for reassignment:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch tasks for reassignment'
    });
  }
});

export default router;
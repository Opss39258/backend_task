// backend/routes/users.js - COMPLETE FIXED VERSION
import express from 'express';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';

const router = express.Router();

// Apply middleware
router.use(switchCompanyDatabase);
router.use(authenticateToken);

// Get all users - FIXED: Remove status filter to show ALL users
router.get('/', async (req, res) => {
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
router.get('/:id', async (req, res) => {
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
router.put('/:id/status', async (req, res) => {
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
router.put('/:id/permissions', async (req, res) => {
  try {
    const { id } = req.params;
    const { permissions } = req.body;
    
    console.log(`🔄 Updating permissions for user: ${id}`, permissions);
    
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

// Update user role
router.put('/:id/role', async (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;
    
    console.log(`🔄 Updating role for user: ${id} to ${role}`);
    
    if (!role || !['admin', 'user'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role. Must be "admin" or "user"' });
    }
    
    // Check if user exists
    const [users] = await req.companyPool.execute(
      'SELECT id, name FROM users WHERE id = ?',
      [id]
    );
    
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    await req.companyPool.execute(
      'UPDATE users SET role = ?, updatedAt = NOW() WHERE id = ?',
      [role, id]
    );
    
    console.log(`✅ User role updated to: ${role}`);
    res.json({ 
      message: 'User role updated successfully',
      userId: id,
      newRole: role
    });
  } catch (error) {
    console.error('❌ Error updating user role:', error);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

// Reset user password
router.put('/:id/reset-password', async (req, res) => {
  try {
    const { id } = req.params;
    const { newPassword } = req.body;
    
    console.log(`🔄 Resetting password for user: ${id}`);
    
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }
    
    // Check if user exists
    const [users] = await req.companyPool.execute(
      'SELECT id, name FROM users WHERE id = ?',
      [id]
    );
    
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Hash the new password (you need to import bcrypt at the top)
    import('bcryptjs').then(async (bcrypt) => {
      const saltRounds = 10;
      const hashedPassword = await bcrypt.hash(newPassword, saltRounds);
      
      await req.companyPool.execute(
        'UPDATE users SET password = ?, updatedAt = NOW() WHERE id = ?',
        [hashedPassword, id]
      );
      
      console.log(`✅ Password reset for user: ${id}`);
      res.json({ 
        message: 'Password reset successfully',
        userId: id
      });
    }).catch(bcryptError => {
      console.error('❌ Error with bcrypt:', bcryptError);
      res.status(500).json({ error: 'Failed to hash password' });
    });
    
  } catch (error) {
    console.error('❌ Error resetting password:', error);
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

// Delete user
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    console.log(`🗑️ Deleting user: ${id}`);
    
    // Check if user exists
    const [users] = await req.companyPool.execute(
      'SELECT id, name FROM users WHERE id = ?',
      [id]
    );
    
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const user = users[0];
    
    // Don't allow self-deletion
    if (req.user.id === id) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }
    
    // Delete user
    await req.companyPool.execute('DELETE FROM users WHERE id = ?', [id]);
    
    console.log(`✅ User deleted: ${user.name} (ID: ${id})`);
    res.json({ 
      message: 'User deleted successfully',
      deletedUserId: id,
      deletedUserName: user.name
    });
    
  } catch (error) {
    console.error('❌ Error deleting user:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// Search users
router.get('/search', async (req, res) => {
  try {
    const { q } = req.query;
    
    if (!q || q.trim() === '') {
      return res.json({ users: [] });
    }
    
    console.log(`🔍 Searching users with query: ${q}`);
    
    const searchTerm = `%${q}%`;
    const [users] = await req.companyPool.execute(
      `SELECT id, user_id, name, email, mobile, role, status 
       FROM users 
       WHERE name LIKE ? OR email LIKE ? OR user_id LIKE ?
       ORDER BY name ASC
       LIMIT 20`,
      [searchTerm, searchTerm, searchTerm]
    );
    
    console.log(`✅ Found ${users.length} users matching "${q}"`);
    res.json({ users });
    
  } catch (error) {
    console.error('❌ Error searching users:', error);
    res.status(500).json({ error: 'Failed to search users' });
  }
});

// Get current user (for permission refresh)
router.get('/current/me', async (req, res) => {
  try {
    const currentUserId = req.user.id;
    
    console.log(`📋 Fetching current user data: ${currentUserId}`);
    
    const [users] = await req.companyPool.execute(
      `SELECT id, user_id, name, email, mobile, role, status, permissions,
              profile_photo_url, pan_card_url, aadhar_card_url,
              pan_card_number, aadhar_card_number, documents_updated_at,
              createdAt 
       FROM users WHERE id = ?`,
      [currentUserId]
    );
    
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const user = users[0];
    
    // Parse permissions
    let permissions = {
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
        permissions = { ...permissions, ...parsed };
      } catch (error) {
        console.error('Error parsing permissions:', error);
      }
    }
    
    const userResponse = {
      id: user.id,
      userId: user.user_id,
      name: user.name,
      email: user.email,
      mobile: user.mobile,
      role: user.role,
      status: user.status,
      permissions: permissions,
      profile_photo_url: user.profile_photo_url,
      pan_card_url: user.pan_card_url,
      aadhar_card_url: user.aadhar_card_url,
      pan_card_number: user.pan_card_number,
      aadhar_card_number: user.aadhar_card_number,
      documents_updated_at: user.documents_updated_at,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt
    };
    
    console.log(`✅ Current user data fetched for: ${user.name}`);
    res.json(userResponse);
    
  } catch (error) {
    console.error('❌ Error fetching current user:', error);
    res.status(500).json({ error: 'Failed to fetch user data' });
  }
});

export default router;
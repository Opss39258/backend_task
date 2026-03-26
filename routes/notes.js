import express from 'express';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';

const router = express.Router();

// Apply middleware
router.use(switchCompanyDatabase);
router.use(authenticateToken);

// Initialize notes table
const initializeNotesTable = async (pool) => {
  try {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS notes (
        id INT AUTO_INCREMENT PRIMARY KEY,
        party_name VARCHAR(255) NOT NULL,
        party_type VARCHAR(100) NOT NULL,
        custom_party_name VARCHAR(255) NULL,
        note_type ENUM('Income Tax', 'GST', 'Books', 'Companies Act', 'Others') NOT NULL,
        custom_note_type VARCHAR(255) NULL,
        description TEXT NOT NULL,
        created_by INT NOT NULL,
        created_by_name VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        visible_to_users JSON DEFAULT NULL,
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE,
        INDEX idx_party_name (party_name),
        INDEX idx_note_type (note_type),
        INDEX idx_created_by (created_by),
        INDEX idx_created_at (created_at)
      )
    `);
    console.log('✅ Notes table initialized/verified');
  } catch (error) {
    console.error('❌ Error initializing notes table:', error);
    throw error;
  }
};

// Get all notes with filtering
router.get('/', async (req, res) => {
  try {
    const { party_name, note_type, start_date, end_date, view_type = 'my' } = req.query;
    const currentUser = req.user;
    
    let query = `
      SELECT n.*, u.name as created_by_name, u.email as created_by_email
      FROM notes n 
      LEFT JOIN users u ON n.created_by = u.id 
      WHERE 1=1
    `;
    const params = [];

    // Filter by view type
    if (view_type === 'my') {
      query += ' AND n.created_by = ?';
      params.push(currentUser.id);
    } else if (view_type === 'shared') {
      query += ' AND (n.created_by != ? AND JSON_CONTAINS(n.visible_to_users, ?))';
      params.push(currentUser.id, JSON.stringify([currentUser.id]));
    } else if (view_type === 'all') {
      if (currentUser.role !== 'admin') {
        query += ' AND (n.created_by = ? OR JSON_CONTAINS(n.visible_to_users, ?))';
        params.push(currentUser.id, JSON.stringify([currentUser.id]));
      }
    }

    if (party_name && party_name !== 'all') {
      query += ' AND n.party_name = ?';
      params.push(party_name);
    }

    if (note_type && note_type !== 'all') {
      query += ' AND n.note_type = ?';
      params.push(note_type);
    }

    if (start_date) {
      query += ' AND DATE(n.created_at) >= ?';
      params.push(start_date);
    }

    if (end_date) {
      query += ' AND DATE(n.created_at) <= ?';
      params.push(end_date);
    }

    query += ' ORDER BY n.created_at DESC';

    const [notes] = await req.companyPool.execute(query, params);
    
    // Parse visible_to_users JSON for each note
    const processedNotes = notes.map(note => {
      let visibleUsers = [];
      try {
        if (note.visible_to_users) {
          if (typeof note.visible_to_users === 'string') {
            visibleUsers = JSON.parse(note.visible_to_users);
          } else if (Array.isArray(note.visible_to_users)) {
            visibleUsers = note.visible_to_users;
          }
        }
      } catch (error) {
        console.error('Error parsing visible_to_users:', error);
        visibleUsers = [];
      }
      return {
        ...note,
        visible_to_users: visibleUsers
      };
    });
    
    res.json({
      success: true,
      data: processedNotes,
      total: processedNotes.length,
      view_type: view_type,
      user_id: currentUser.id,
      user_role: currentUser.role
    });
  } catch (error) {
    console.error('❌ Error fetching notes:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch notes',
      details: error.message
    });
  }
});

// Get notes by party name
router.get('/party/:party_name', async (req, res) => {
  try {
    const { party_name } = req.params;
    const { view_type = 'my' } = req.query;
    const currentUser = req.user;
    
    let query = `
      SELECT n.*, u.name as created_by_name, u.email as created_by_email
      FROM notes n 
      LEFT JOIN users u ON n.created_by = u.id 
      WHERE n.party_name = ?
    `;
    const params = [party_name];

    if (view_type === 'my') {
      query += ' AND n.created_by = ?';
      params.push(currentUser.id);
    } else if (view_type === 'shared') {
      query += ' AND (n.created_by != ? AND JSON_CONTAINS(n.visible_to_users, ?))';
      params.push(currentUser.id, JSON.stringify([currentUser.id]));
    } else if (view_type === 'all') {
      if (currentUser.role !== 'admin') {
        query += ' AND (n.created_by = ? OR JSON_CONTAINS(n.visible_to_users, ?))';
        params.push(currentUser.id, JSON.stringify([currentUser.id]));
      }
    }

    query += ' ORDER BY n.created_at DESC';

    const [notes] = await req.companyPool.execute(query, params);
    
    const processedNotes = notes.map(note => {
      let visibleUsers = [];
      try {
        if (note.visible_to_users) {
          if (typeof note.visible_to_users === 'string') {
            visibleUsers = JSON.parse(note.visible_to_users);
          } else if (Array.isArray(note.visible_to_users)) {
            visibleUsers = note.visible_to_users;
          }
        }
      } catch (error) {
        visibleUsers = [];
      }
      return {
        ...note,
        visible_to_users: visibleUsers
      };
    });
    
    res.json({
      success: true,
      data: processedNotes,
      total: processedNotes.length,
      view_type: view_type
    });
  } catch (error) {
    console.error('❌ Error fetching notes by party:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch notes for this party'
    });
  }
});

// Get available party names
router.get('/parties', async (req, res) => {
  try {
    const { view_type = 'my' } = req.query;
    const currentUser = req.user;
    
    let query = `
      SELECT DISTINCT 
        party_name,
        CASE 
          WHEN party_type = 'Others' THEN custom_party_name 
          ELSE party_name 
        END as display_name
      FROM notes 
      WHERE 1=1
    `;
    const params = [];

    if (view_type === 'my') {
      query += ' AND created_by = ?';
      params.push(currentUser.id);
    } else if (view_type === 'shared') {
      query += ' AND (created_by != ? AND JSON_CONTAINS(visible_to_users, ?))';
      params.push(currentUser.id, JSON.stringify([currentUser.id]));
    } else if (view_type === 'all') {
      if (currentUser.role !== 'admin') {
        query += ' AND (created_by = ? OR JSON_CONTAINS(visible_to_users, ?))';
        params.push(currentUser.id, JSON.stringify([currentUser.id]));
      }
    }

    query += ' ORDER BY display_name';

    const [parties] = await req.companyPool.execute(query, params);
    
    res.json({
      success: true,
      data: parties,
      view_type: view_type
    });
  } catch (error) {
    console.error('❌ Error fetching parties:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch parties'
    });
  }
});

// Create new note with visibility options
router.post('/', async (req, res) => {
  try {
    await initializeNotesTable(req.companyPool);
    
    const {
      party_type,
      custom_party_name,
      note_type,
      custom_note_type,
      description,
      visible_to_users = []
    } = req.body;

    if (!party_type || !note_type || !description) {
      return res.status(400).json({
        success: false,
        error: 'Party type, note type, and description are required'
      });
    }

    const party_name = party_type === 'Others' ? custom_party_name : party_type;
    
    if (!party_name) {
      return res.status(400).json({
        success: false,
        error: 'Party name is required when selecting Others'
      });
    }

    const final_note_type = note_type === 'Others' ? custom_note_type : note_type;
    
    if (!final_note_type) {
      return res.status(400).json({
        success: false,
        error: 'Note type is required when selecting Others'
      });
    }

    let visibleUsersJSON = null;
    if (Array.isArray(visible_to_users) && visible_to_users.length > 0) {
      visibleUsersJSON = JSON.stringify(visible_to_users);
    }

    const [result] = await req.companyPool.execute(
      `INSERT INTO notes 
       (party_name, party_type, custom_party_name, note_type, custom_note_type, 
        description, created_by, created_by_name, visible_to_users) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        party_name,
        party_type,
        custom_party_name || null,
        note_type,
        custom_note_type || null,
        description,
        req.user.id,
        req.user.name,
        visibleUsersJSON
      ]
    );

    const [notes] = await req.companyPool.execute(
      `SELECT n.*, u.name as created_by_name, u.email as created_by_email
       FROM notes n 
       LEFT JOIN users u ON n.created_by = u.id 
       WHERE n.id = ?`,
      [result.insertId]
    );

    res.status(201).json({
      success: true,
      message: 'Note created successfully',
      data: notes[0]
    });
  } catch (error) {
    console.error('❌ Error creating note:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create note: ' + error.message
    });
  }
});

// Update note with visibility options
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const {
      party_type,
      custom_party_name,
      note_type,
      custom_note_type,
      description,
      visible_to_users = []
    } = req.body;

    if (!party_type || !note_type || !description) {
      return res.status(400).json({
        success: false,
        error: 'Party type, note type, and description are required'
      });
    }

    const party_name = party_type === 'Others' ? custom_party_name : party_type;
    
    if (!party_name) {
      return res.status(400).json({
        success: false,
        error: 'Party name is required when selecting Others'
      });
    }

    const final_note_type = note_type === 'Others' ? custom_note_type : note_type;
    
    if (!final_note_type) {
      return res.status(400).json({
        success: false,
        error: 'Note type is required when selecting Others'
      });
    }

    const [existingNotes] = await req.companyPool.execute(
      'SELECT * FROM notes WHERE id = ?',
      [id]
    );

    if (existingNotes.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Note not found'
      });
    }

    const existingNote = existingNotes[0];
    
    if (req.user.role !== 'admin' && existingNote.created_by !== req.user.id) {
      return res.status(403).json({
        success: false,
        error: 'You can only update your own notes'
      });
    }

    let visibleUsersJSON = null;
    if (Array.isArray(visible_to_users) && visible_to_users.length > 0) {
      visibleUsersJSON = JSON.stringify(visible_to_users);
    }

    await req.companyPool.execute(
      `UPDATE notes SET 
        party_name = ?, 
        party_type = ?, 
        custom_party_name = ?, 
        note_type = ?, 
        custom_note_type = ?, 
        description = ?,
        visible_to_users = ?,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        party_name,
        party_type,
        custom_party_name || null,
        note_type,
        custom_note_type || null,
        description,
        visibleUsersJSON,
        id
      ]
    );

    const [notes] = await req.companyPool.execute(
      `SELECT n.*, u.name as created_by_name, u.email as created_by_email
       FROM notes n 
       LEFT JOIN users u ON n.created_by = u.id 
       WHERE n.id = ?`,
      [id]
    );

    res.json({
      success: true,
      message: 'Note updated successfully',
      data: notes[0]
    });
  } catch (error) {
    console.error('❌ Error updating note:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update note: ' + error.message
    });
  }
});

// Delete note
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const [existingNotes] = await req.companyPool.execute(
      'SELECT * FROM notes WHERE id = ?',
      [id]
    );

    if (existingNotes.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Note not found'
      });
    }

    const existingNote = existingNotes[0];
    
    if (req.user.role !== 'admin' && existingNote.created_by !== req.user.id) {
      return res.status(403).json({
        success: false,
        error: 'You can only delete your own notes'
      });
    }

    await req.companyPool.execute('DELETE FROM notes WHERE id = ?', [id]);

    res.json({
      success: true,
      message: 'Note deleted successfully'
    });
  } catch (error) {
    console.error('❌ Error deleting note:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete note'
    });
  }
});

// Get users for sharing dropdown
router.get('/shareable-users', async (req, res) => {
  try {
    const currentUserId = req.user.id;
    
    const [users] = await req.companyPool.execute(`
      SELECT id, name, email, role, status 
      FROM users 
      WHERE status = 'active' AND id != ?
      ORDER BY name ASC
    `, [currentUserId]);

    res.json({
      success: true,
      data: users
    });
  } catch (error) {
    console.error('❌ Error fetching shareable users:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch users'
    });
  }
});

// ADMIN: Get all notes with filters
router.get('/admin/all', async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Only administrators can access all notes'
      });
    }

    const { 
      party_name, 
      note_type, 
      start_date, 
      end_date, 
      user_id,
      page = 1,
      limit = 50
    } = req.query;
    
    const offset = (page - 1) * limit;
    
    const whereConditions = [];
    const params = [];

    if (user_id && user_id !== '' && user_id !== 'all') {
      const userIds = user_id.split(',');
      whereConditions.push(`n.created_by IN (${userIds.map(() => '?').join(',')})`);
      params.push(...userIds);
    }

    if (party_name && party_name !== '' && party_name !== 'all') {
      whereConditions.push('n.party_name = ?');
      params.push(party_name);
    }

    if (note_type && note_type !== '' && note_type !== 'all') {
      whereConditions.push('n.note_type = ?');
      params.push(note_type);
    }

    if (start_date && start_date !== '') {
      whereConditions.push('DATE(n.created_at) >= ?');
      params.push(start_date);
    }

    if (end_date && end_date !== '') {
      whereConditions.push('DATE(n.created_at) <= ?');
      params.push(end_date);
    }

    const whereClause = whereConditions.length > 0 
      ? `WHERE ${whereConditions.join(' AND ')}` 
      : '';

    const countQuery = `SELECT COUNT(*) as total FROM notes n ${whereClause}`;
    const [countResult] = await req.companyPool.execute(countQuery, params);
    const total = countResult[0].total;

    const mainQuery = `
      SELECT 
        n.*,
        u.name as created_by_name,
        u.email as user_email,
        u.role as user_role
      FROM notes n
      LEFT JOIN users u ON n.created_by = u.id
      ${whereClause}
      ORDER BY n.created_at DESC 
      LIMIT ${parseInt(limit)} OFFSET ${parseInt(offset)}
    `;
    
    let notes;
    if (params.length > 0) {
      [notes] = await req.companyPool.execute(mainQuery, params);
    } else {
      [notes] = await req.companyPool.execute(mainQuery);
    }
    
    const processedNotes = notes.map(note => {
      let visibleUsers = [];
      try {
        if (note.visible_to_users) {
          if (typeof note.visible_to_users === 'string') {
            visibleUsers = JSON.parse(note.visible_to_users);
          } else if (Array.isArray(note.visible_to_users)) {
            visibleUsers = note.visible_to_users;
          }
        }
      } catch (error) {
        visibleUsers = [];
      }
      return {
        ...note,
        visible_to_users: visibleUsers
      };
    });
    
    res.json({
      success: true,
      data: processedNotes,
      total: total,
      page: parseInt(page),
      limit: parseInt(limit),
      pages: Math.ceil(total / limit),
      view_type: 'admin'
    });
  } catch (error) {
    console.error('❌ Error fetching all notes:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch notes',
      details: error.message
    });
  }
});

// Export notes to CSV
router.get('/export', async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Only administrators can export notes'
      });
    }

    const { party_name, note_type, start_date, end_date, user_id } = req.query;
    
    let query = `
      SELECT 
        n.id,
        n.party_name,
        n.party_type,
        n.note_type,
        n.description,
        u.name as created_by_name,
        u.email as created_by_email,
        n.created_at,
        n.updated_at,
        JSON_LENGTH(n.visible_to_users) as visible_users_count
      FROM notes n 
      LEFT JOIN users u ON n.created_by = u.id 
      WHERE 1=1
    `;
    const params = [];

    if (party_name && party_name !== 'all') {
      query += ' AND n.party_name = ?';
      params.push(party_name);
    }

    if (note_type && note_type !== 'all') {
      query += ' AND n.note_type = ?';
      params.push(note_type);
    }

    if (start_date) {
      query += ' AND DATE(n.created_at) >= ?';
      params.push(start_date);
    }

    if (end_date) {
      query += ' AND DATE(n.created_at) <= ?';
      params.push(end_date);
    }

    if (user_id && user_id !== 'all') {
      const userIds = user_id.split(',');
      query += ` AND n.created_by IN (${userIds.map(() => '?').join(',')})`;
      params.push(...userIds);
    }

    query += ' ORDER BY n.created_at DESC';

    const [notes] = await req.companyPool.execute(query, params);

    const headers = [
      'ID', 'Party Name', 'Party Type', 'Note Type', 'Description',
      'Created By', 'Creator Email', 'Created At', 'Updated At', 'Visible Users Count'
    ];

    const csvRows = [headers.join(',')];

    notes.forEach(note => {
      const row = [
        `"${note.id}"`,
        `"${note.party_name || ''}"`,
        `"${note.party_type || ''}"`,
        `"${note.note_type || ''}"`,
        `"${(note.description || '').replace(/"/g, '""')}"`,
        `"${note.created_by_name || ''}"`,
        `"${note.created_by_email || ''}"`,
        `"${note.created_at || ''}"`,
        `"${note.updated_at || ''}"`,
        `"${note.visible_users_count || 0}"`
      ];
      csvRows.push(row.join(','));
    });

    const csvContent = csvRows.join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="notes_export_${new Date().toISOString().split('T')[0]}.csv"`);
    res.send(csvContent);

  } catch (error) {
    console.error('❌ Error exporting notes:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to export notes'
    });
  }
});

// Get note statistics
router.get('/statistics', async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Only administrators can view statistics'
      });
    }

    const [totalNotes] = await req.companyPool.execute('SELECT COUNT(*) as count FROM notes');
    const [totalUsers] = await req.companyPool.execute('SELECT COUNT(DISTINCT created_by) as count FROM notes');
    const [notesByType] = await req.companyPool.execute(`
      SELECT note_type, COUNT(*) as count 
      FROM notes 
      GROUP BY note_type 
      ORDER BY count DESC
    `);
    const [notesByUser] = await req.companyPool.execute(`
      SELECT u.name, u.email, COUNT(*) as count 
      FROM notes n 
      JOIN users u ON n.created_by = u.id 
      GROUP BY n.created_by, u.name, u.email 
      ORDER BY count DESC
      LIMIT 10
    `);
    const [recentActivity] = await req.companyPool.execute(`
      SELECT 
        DATE(created_at) as date,
        COUNT(*) as notes_count,
        COUNT(DISTINCT created_by) as active_users
      FROM notes 
      WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
      GROUP BY DATE(created_at)
      ORDER BY date DESC
    `);

    res.json({
      success: true,
      statistics: {
        totalNotes: totalNotes[0].count,
        totalUsers: totalUsers[0].count,
        averageNotesPerUser: totalNotes[0].count / (totalUsers[0].count || 1),
        notesByType,
        topUsers: notesByUser,
        recentActivity,
        timeRange: 'last 7 days'
      }
    });

  } catch (error) {
    console.error('❌ Error fetching statistics:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch statistics'
    });
  }
});

// Bulk update notes
router.put('/bulk-update', async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Only administrators can perform bulk updates'
      });
    }

    const { noteIds, updates } = req.body;

    if (!noteIds || !Array.isArray(noteIds) || noteIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No note IDs provided'
      });
    }

    const allowedUpdates = ['party_type', 'note_type', 'description', 'visible_to_users'];
    const updateKeys = Object.keys(updates).filter(key => allowedUpdates.includes(key));

    if (updateKeys.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No valid update fields provided'
      });
    }

    const setClause = updateKeys.map(key => {
      if (key === 'visible_to_users') {
        return `${key} = ?`;
      }
      return `${key} = ?`;
    }).join(', ');

    const updateValues = updateKeys.map(key => {
      if (key === 'visible_to_users') {
        return JSON.stringify(updates[key]);
      }
      return updates[key];
    });

    const placeholders = noteIds.map(() => '?').join(',');
    const query = `UPDATE notes SET ${setClause}, updated_at = CURRENT_TIMESTAMP WHERE id IN (${placeholders})`;
    const params = [...updateValues, ...noteIds];

    await req.companyPool.execute(query, params);

    res.json({
      success: true,
      message: `Updated ${noteIds.length} notes successfully`,
      updatedCount: noteIds.length
    });

  } catch (error) {
    console.error('❌ Error in bulk update:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update notes'
    });
  }
});

// UPDATE NOTE VISIBILITY - FIXED VERSION
router.put('/:id/visibility', authenticateToken, async (req, res) => {
  try {
    const noteId = req.params.id;
    const { visible_to_users } = req.body;
    const userId = req.user.id;
    
    // Check if note exists - FIXED: Use created_by instead of user_id
    const [note] = await req.companyPool.execute(
      'SELECT created_by FROM notes WHERE id = ?',
      [noteId]
    );
    
    if (note.length === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'Note not found' 
      });
    }
    
    // Check if user owns the note or is admin
    if (note[0].created_by !== userId && req.user.role !== 'admin') {
      return res.status(403).json({ 
        success: false,
        error: 'You can only update your own notes' 
      });
    }
    
    // Ensure visible_to_users is valid JSON string
    let visibilityJson;
    if (Array.isArray(visible_to_users)) {
      // Limit array size to prevent "Data too long" error
      const MAX_USERS = 100;
      const limitedUsers = visible_to_users.slice(0, MAX_USERS);
      visibilityJson = JSON.stringify(limitedUsers);
      
      if (visible_to_users.length > MAX_USERS) {
        console.warn(`⚠️ Limited visible users from ${visible_to_users.length} to ${MAX_USERS}`);
      }
    } else if (typeof visible_to_users === 'string') {
      try {
        const parsed = JSON.parse(visible_to_users);
        const limitedUsers = Array.isArray(parsed) ? parsed.slice(0, 100) : [];
        visibilityJson = JSON.stringify(limitedUsers);
      } catch {
        visibilityJson = JSON.stringify([]);
      }
    } else {
      visibilityJson = JSON.stringify([]);
    }
    
    // Update the note visibility
    await req.companyPool.execute(
      `UPDATE notes 
       SET visible_to_users = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [visibilityJson, noteId]
    );
    
    res.json({
      success: true,
      message: 'Note visibility updated successfully',
      noteId: noteId,
      visible_to_users: JSON.parse(visibilityJson)
    });
    
  } catch (error) {
    console.error('❌ Error updating note visibility:', error);
    
    // Handle specific MySQL errors
    if (error.code === 'ER_DATA_TOO_LONG') {
      return res.status(400).json({ 
        success: false,
        error: 'Too many users selected for sharing. Please select fewer users.',
        code: 'DATA_TOO_LONG'
      });
    }
    
    res.status(500).json({ 
      success: false,
      error: 'Failed to update note visibility',
      details: error.message
    });
  }
});

export default router;
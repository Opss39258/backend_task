// backend/routes/taskAttachments.js - COMPLETE FIXED VERSION
import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import mysql from 'mysql2/promise';
import authenticateToken from '../middleware/auth.js';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';

const router = express.Router();

// Apply company database switching middleware
router.use(switchCompanyDatabase);

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    try {
      const taskId = req.params.taskId;
      if (!taskId) {
        return cb(new Error('Task ID is required'), null);
      }
      
      // Create task-specific directory
      const uploadDir = path.join(
        process.cwd(), 
        'uploads', 
        'task-attachments', 
        `task-${taskId}`
      );
      
      // Create directory if it doesn't exist
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
        console.log(`📁 Created upload directory: ${uploadDir}`);
      }
      
      cb(null, uploadDir);
    } catch (error) {
      cb(error, null);
    }
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    const safeFilename = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `attachment-${uniqueSuffix}-${safeFilename}`);
  }
});

// File filter
const fileFilter = (req, file, cb) => {
  const allowedTypes = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/gif',
    'image/webp',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'application/zip',
    'application/x-rar-compressed',
    'application/x-7z-compressed'
  ];
  
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(`File type ${file.mimetype} not allowed. Allowed types: images, PDF, DOC, DOCX, XLS, XLSX, TXT, ZIP, RAR, 7Z`), false);
  }
};

const upload = multer({
  storage: storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit per file
    files: 10 // Max 10 files per request
  },
  fileFilter: fileFilter
});

// ========== HELPER FUNCTIONS ==========

// Format file size to human readable format
const formatFileSize = (bytes) => {
  if (bytes === 0) return '0 Bytes';
  
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

// Check if user has permission to access task attachments - FIXED VERSION
const checkTaskPermission = async (req, taskId) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;
    
    // Admin has full access
    if (userRole === 'admin') {
      return { canAccess: true, canModify: true };
    }
    
    // Check if user is assigned to or created the task
    const [tasks] = await req.companyPool.execute(
      `SELECT assignedTo, assignedBy, created_by_user 
       FROM tasks 
       WHERE id = ?`,
      [taskId]
    );
    
    if (tasks.length === 0) {
      return { canAccess: false, canModify: false, message: 'Task not found' };
    }
    
    const task = tasks[0];
    
    // FIX: Handle both string and number comparisons
    const isAssignedTo = task.assignedTo && 
      (task.assignedTo.toString() === userId.toString() || 
       task.assignedTo === userId);
    
    const isAssignedBy = task.assignedBy && 
      (task.assignedBy.toString() === userId.toString() || 
       task.assignedBy === userId);
    
    console.log('🔐 Task permission check:', {
      userId,
      taskId,
      isAssignedTo,
      isAssignedBy,
      taskAssignedTo: task.assignedTo,
      taskAssignedBy: task.assignedBy
    });
    
    // User can access if:
    // 1. They are assigned to the task
    // 2. They created/assigned the task
    const canAccess = isAssignedTo || isAssignedBy;
    const canModify = isAssignedTo; // Only assigned users can modify
    
    return { canAccess, canModify };
    
  } catch (error) {
    console.error('❌ Error checking task permission:', error);
    return { canAccess: false, canModify: false, error: error.message };
  }
};

// Check if user has permission to modify attachment - FIXED VERSION
const checkAttachmentPermission = async (req, taskId, attachmentId) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;
    
    // Admin has full permission
    if (userRole === 'admin') {
      return { canDelete: true, canDownload: true, canView: true };
    }
    
    // Check task permission first
    const taskPermission = await checkTaskPermission(req, taskId);
    if (!taskPermission.canAccess) {
      return { 
        canDelete: false, 
        canDownload: false, 
        canView: false, 
        message: 'No task access' 
      };
    }
    
    // Check who uploaded the attachment
    const [attachments] = await req.companyPool.execute(
      `SELECT user_id 
       FROM task_attachments 
       WHERE id = ? AND task_id = ? AND is_deleted = 0`,
      [attachmentId, taskId]
    );
    
    if (attachments.length === 0) {
      return { 
        canDelete: false, 
        canDownload: false, 
        canView: false, 
        message: 'Attachment not found' 
      };
    }
    
    const attachment = attachments[0];
    
    // FIX: Handle both string and number comparisons
    const isUploader = attachment.user_id && 
      (attachment.user_id.toString() === userId.toString() || 
       attachment.user_id === userId);
    
    // Get task assignment info
    const [tasks] = await req.companyPool.execute(
      'SELECT assignedTo FROM tasks WHERE id = ?',
      [taskId]
    );
    
    const isAssignedTo = tasks.length > 0 && tasks[0].assignedTo && 
      (tasks[0].assignedTo.toString() === userId.toString() || 
       tasks[0].assignedTo === userId);
    
    // User can delete if:
    // 1. They uploaded the file OR
    // 2. They are assigned to the task
    const canDelete = isUploader || isAssignedTo;
    const canDownload = true; // Anyone with task access can download
    const canView = true; // Anyone with task access can view
    
    console.log('🔐 Attachment permission result:', { 
      canDelete, 
      canDownload, 
      canView, 
      isUploader, 
      isAssignedTo 
    });
    
    return { canDelete, canDownload, canView };
    
  } catch (error) {
    console.error('❌ Error checking attachment permission:', error);
    return { 
      canDelete: false, 
      canDownload: false, 
      canView: false, 
      error: error.message 
    };
  }
};

// Ensure upload directories exist on startup
const ensureUploadDirectories = () => {
  const baseUploadDir = path.join(process.cwd(), 'uploads', 'task-attachments');
  
  if (!fs.existsSync(baseUploadDir)) {
    fs.mkdirSync(baseUploadDir, { recursive: true });
    console.log(`📁 Created base upload directory: ${baseUploadDir}`);
  }
};

// Initialize upload directories
ensureUploadDirectories();

// ========== ROUTES ==========

// 1. UPLOAD ATTACHMENTS TO TASK
router.post('/tasks/:taskId/attachments/upload', 
  authenticateToken,
  upload.array('files', 10),
  async (req, res) => {
    let connection;
    try {
      const { taskId } = req.params;
      const { description } = req.body;
      const userId = req.user.id;
      const userName = req.user.name || req.user.email || 'User';
      const files = req.files;
      
      console.log('📤 Uploading attachments for task:', {
        taskId,
        userId,
        userName,
        fileCount: files?.length || 0
      });
      
      // Validate input
      if (!taskId || taskId.trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'Task ID is required'
        });
      }
      
      if (!files || files.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'No files uploaded'
        });
      }
      
      // Check task permission
      const permission = await checkTaskPermission(req, taskId);
      if (!permission.canAccess) {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to upload files to this task'
        });
      }
      
      // Get database connection
      connection = await req.companyPool.getConnection();
      
      // Verify task exists
      const [tasks] = await connection.execute(
        'SELECT id FROM tasks WHERE id = ?',
        [taskId]
      );
      
      if (tasks.length === 0) {
        await connection.release();
        return res.status(404).json({
          success: false,
          error: 'Task not found'
        });
      }
      
      const attachments = [];
      
      // Process each uploaded file
      for (const file of files) {
        const fileUrl = `/uploads/task-attachments/task-${taskId}/${file.filename}`;
        const filePath = path.join(
          process.cwd(),
          'uploads',
          'task-attachments',
          `task-${taskId}`,
          file.filename
        );
        
        // Verify file was saved
        if (!fs.existsSync(filePath)) {
          console.error(`❌ File not saved: ${filePath}`);
          continue;
        }
        
        // Insert attachment record into database
        const [result] = await connection.execute(
          `INSERT INTO task_attachments 
           (task_id, user_id, user_name, file_name, original_name, file_size, file_type, file_url, file_path, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            taskId,
            userId,
            userName,
            file.filename,
            file.originalname,
            file.size,
            file.mimetype,
            fileUrl,
            filePath,
            description || 'Attached to task'
          ]
        );
        
        attachments.push({
          id: result.insertId,
          task_id: taskId,
          user_id: userId,
          user_name: userName,
          file_name: file.filename,
          original_name: file.originalname,
          file_size: file.size,
          file_size_formatted: formatFileSize(file.size),
          file_type: file.mimetype,
          file_url: fileUrl,
          file_path: filePath,
          description: description || 'Attached to task',
          uploaded_at: new Date().toISOString(),
          is_deleted: 0,
          canDelete: true // Uploader can delete their own files
        });
        
        console.log(`✅ File uploaded: ${file.originalname} (${formatFileSize(file.size)})`);
      }
      
      await connection.release();
      
      if (attachments.length === 0) {
        return res.status(500).json({
          success: false,
          error: 'No files were successfully uploaded'
        });
      }
      
      res.status(201).json({
        success: true,
        message: `Successfully uploaded ${attachments.length} file(s)`,
        attachments: attachments,
        taskId: taskId,
        uploadedBy: {
          id: userId,
          name: userName
        }
      });
      
    } catch (error) {
      console.error('❌ Upload error:', error);
      
      // Release connection if it exists
      if (connection) {
        await connection.release();
      }
      
      // Clean up uploaded files if there was an error
      if (req.files && req.files.length > 0) {
        req.files.forEach(file => {
          try {
            if (file.path && fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
              console.log(`🗑️ Cleaned up file: ${file.path}`);
            }
          } catch (cleanupError) {
            console.error('❌ Error cleaning up file:', cleanupError);
          }
        });
      }
      
      res.status(500).json({
        success: false,
        error: 'Failed to upload files',
        message: error.message,
        sqlMessage: error.sqlMessage,
        details: process.env.NODE_ENV === 'development' ? error.stack : undefined
      });
    }
  }
);

// 2. GET ALL ATTACHMENTS FOR A TASK
router.get('/tasks/:taskId/attachments', 
  authenticateToken,
  async (req, res) => {
    try {
      const { taskId } = req.params;
      
      console.log('📥 Fetching attachments for task:', taskId);
      
      if (!taskId || taskId.trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'Task ID is required'
        });
      }
      
      // Check task permission
      const permission = await checkTaskPermission(req, taskId);
      if (!permission.canAccess) {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to view attachments for this task'
        });
      }
      
      // Get attachments from database
      const [attachments] = await req.companyPool.execute(
        `SELECT * FROM task_attachments 
         WHERE task_id = ? AND is_deleted = 0 
         ORDER BY uploaded_at DESC`,
        [taskId]
      );
      
      // Add permission flags and check file existence
      const attachmentsWithPermissions = await Promise.all(
        attachments.map(async (attachment) => {
          const filePath = path.join(
            process.cwd(),
            'uploads',
            'task-attachments',
            `task-${taskId}`,
            attachment.file_name
          );
          
          const fileExists = fs.existsSync(filePath);
          const fileSizeFormatted = formatFileSize(attachment.file_size);
          
          // Check permissions
          const permissions = await checkAttachmentPermission(req, taskId, attachment.id);
          
          return {
            ...attachment,
            file_exists: fileExists,
            file_size_formatted: fileSizeFormatted,
            canDelete: permissions.canDelete,
            canDownload: permissions.canDownload,
            canView: permissions.canView,
            // Generate download URL
            download_url: `/api/download/task-attachments/${taskId}/${attachment.id}`
          };
        })
      );
      
      console.log(`✅ Found ${attachmentsWithPermissions.length} attachments for task ${taskId}`);
      
      res.json({
        success: true,
        taskId: taskId,
        attachments: attachmentsWithPermissions,
        total: attachmentsWithPermissions.length,
        message: attachmentsWithPermissions.length > 0 
          ? `${attachmentsWithPermissions.length} attachment(s) found`
          : 'No attachments found for this task'
      });
      
    } catch (error) {
      console.error('❌ Error fetching attachments:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch attachments',
        message: error.message
      });
    }
  }
);

// 3. DOWNLOAD ATTACHMENT
router.get('/tasks/:taskId/attachments/:attachmentId/download',
  authenticateToken,
  async (req, res) => {
    try {
      const { taskId, attachmentId } = req.params;
      const token = req.query.token; // Optional token parameter
      
      console.log('📥 Download request:', { taskId, attachmentId });
      
      if (!taskId || !attachmentId) {
        return res.status(400).json({
          success: false,
          error: 'Task ID and Attachment ID are required'
        });
      }
      
      // Check permission
      const permission = await checkAttachmentPermission(req, taskId, attachmentId);
      if (!permission.canDownload) {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to download this file'
        });
      }
      
      // Get attachment info
      const [attachments] = await req.companyPool.execute(
        `SELECT * FROM task_attachments 
         WHERE id = ? AND task_id = ? AND is_deleted = 0`,
        [attachmentId, taskId]
      );
      
      if (attachments.length === 0) {
        return res.status(404).json({
          success: false,
          error: 'Attachment not found'
        });
      }
      
      const attachment = attachments[0];
      const filePath = path.join(
        process.cwd(),
        'uploads',
        'task-attachments',
        `task-${taskId}`,
        attachment.file_name
      );
      
      // Check if file exists
      if (!fs.existsSync(filePath)) {
        console.error(`❌ File not found: ${filePath}`);
        return res.status(404).json({
          success: false,
          error: 'File not found on server'
        });
      }
      
      // Set headers for download
      res.setHeader('Content-Type', attachment.file_type);
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(attachment.original_name)}"`);
      res.setHeader('Content-Length', attachment.file_size);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Attachment-Id', attachmentId);
      res.setHeader('X-Task-Id', taskId);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Attachment-Id, X-Task-Id');
      
      console.log(`✅ Serving file: ${attachment.original_name} (${formatFileSize(attachment.file_size)})`);
      
      // Stream the file
      const fileStream = fs.createReadStream(filePath);
      fileStream.pipe(res);
      
      fileStream.on('error', (error) => {
        console.error('❌ File stream error:', error);
        if (!res.headersSent) {
          res.status(500).json({
            success: false,
            error: 'Error streaming file'
          });
        }
      });
      
    } catch (error) {
      console.error('❌ Download error:', error);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          error: 'Failed to download file',
          message: error.message
        });
      }
    }
  }
);

// 4. VIEW ATTACHMENT (inline in browser)
router.get('/tasks/:taskId/attachments/:attachmentId/view',
  authenticateToken,
  async (req, res) => {
    try {
      const { taskId, attachmentId } = req.params;
      
      console.log('👁️ View request:', { taskId, attachmentId });
      
      if (!taskId || !attachmentId) {
        return res.status(400).json({
          success: false,
          error: 'Task ID and Attachment ID are required'
        });
      }
      
      // Check permission
      const permission = await checkAttachmentPermission(req, taskId, attachmentId);
      if (!permission.canView) {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to view this file'
        });
      }
      
      // Get attachment info
      const [attachments] = await req.companyPool.execute(
        `SELECT * FROM task_attachments 
         WHERE id = ? AND task_id = ? AND is_deleted = 0`,
        [attachmentId, taskId]
      );
      
      if (attachments.length === 0) {
        return res.status(404).json({
          success: false,
          error: 'Attachment not found'
        });
      }
      
      const attachment = attachments[0];
      const filePath = path.join(
        process.cwd(),
        'uploads',
        'task-attachments',
        `task-${taskId}`,
        attachment.file_name
      );
      
      // Check if file exists
      if (!fs.existsSync(filePath)) {
        console.error(`❌ File not found: ${filePath}`);
        return res.status(404).json({
          success: false,
          error: 'File not found on server'
        });
      }
      
      // Check if file type can be displayed inline
      const canDisplayInline = [
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/gif',
        'image/webp',
        'application/pdf',
        'text/plain'
      ].includes(attachment.file_type);
      
      if (!canDisplayInline) {
        // Force download for non-displayable types
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(attachment.original_name)}"`);
      } else {
        // Display inline for displayable types
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(attachment.original_name)}"`);
      }
      
      res.setHeader('Content-Type', attachment.file_type);
      res.setHeader('Content-Length', attachment.file_size);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      
      console.log(`✅ Displaying file inline: ${attachment.original_name}`);
      
      // Stream the file
      const fileStream = fs.createReadStream(filePath);
      fileStream.pipe(res);
      
    } catch (error) {
      console.error('❌ View error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to view file',
        message: error.message
      });
    }
  }
);

// 5. DELETE ATTACHMENT
router.delete('/tasks/:taskId/attachments/:attachmentId',
  authenticateToken,
  async (req, res) => {
    let connection;
    try {
      const { taskId, attachmentId } = req.params;
      
      console.log('🗑️ Delete request:', { taskId, attachmentId });
      
      if (!taskId || !attachmentId) {
        return res.status(400).json({
          success: false,
          error: 'Task ID and Attachment ID are required'
        });
      }
      
      // Check permission
      const permission = await checkAttachmentPermission(req, taskId, attachmentId);
      if (!permission.canDelete) {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to delete this file'
        });
      }
      
      // Get connection for transaction
      connection = await req.companyPool.getConnection();
      await connection.beginTransaction();
      
      try {
        // Get attachment info before deletion
        const [attachments] = await connection.execute(
          `SELECT * FROM task_attachments 
           WHERE id = ? AND task_id = ? AND is_deleted = 0 
           FOR UPDATE`,
          [attachmentId, taskId]
        );
        
        if (attachments.length === 0) {
          await connection.rollback();
          await connection.release();
          return res.status(404).json({
            success: false,
            error: 'Attachment not found'
          });
        }
        
        const attachment = attachments[0];
        const filePath = path.join(
          process.cwd(),
          'uploads',
          'task-attachments',
          `task-${taskId}`,
          attachment.file_name
        );
        
        // Soft delete in database
        await connection.execute(
          `UPDATE task_attachments 
           SET is_deleted = 1, deleted_at = NOW() 
           WHERE id = ? AND task_id = ?`,
          [attachmentId, taskId]
        );
        
        // Try to delete physical file
        let fileDeleted = false;
        if (fs.existsSync(filePath)) {
          try {
            fs.unlinkSync(filePath);
            fileDeleted = true;
            console.log(`🗑️ Deleted physical file: ${filePath}`);
          } catch (fileError) {
            console.error('❌ Error deleting physical file:', fileError);
            // Continue even if file deletion fails
          }
        }
        
        await connection.commit();
        await connection.release();
        
        console.log(`✅ Attachment ${attachmentId} deleted from task ${taskId}`);
        
        res.json({
          success: true,
          message: 'Attachment deleted successfully',
          attachmentId: attachmentId,
          taskId: taskId,
          fileDeleted: fileDeleted,
          attachment: {
            id: attachmentId,
            original_name: attachment.original_name,
            deleted_at: new Date().toISOString()
          }
        });
        
      } catch (error) {
        await connection.rollback();
        throw error;
      }
      
    } catch (error) {
      console.error('❌ Delete error:', error);
      
      if (connection) {
        await connection.release();
      }
      
      res.status(500).json({
        success: false,
        error: 'Failed to delete attachment',
        message: error.message
      });
    }
  }
);

// 6. GET ATTACHMENT INFO
router.get('/tasks/:taskId/attachments/:attachmentId/info',
  authenticateToken,
  async (req, res) => {
    try {
      const { taskId, attachmentId } = req.params;
      
      console.log('📄 Info request:', { taskId, attachmentId });
      
      if (!taskId || !attachmentId) {
        return res.status(400).json({
          success: false,
          error: 'Task ID and Attachment ID are required'
        });
      }
      
      // Check permission
      const permission = await checkAttachmentPermission(req, taskId, attachmentId);
      
      // Get attachment info
      const [attachments] = await req.companyPool.execute(
        `SELECT * FROM task_attachments 
         WHERE id = ? AND task_id = ?`,
        [attachmentId, taskId]
      );
      
      if (attachments.length === 0) {
        return res.status(404).json({
          success: false,
          error: 'Attachment not found'
        });
      }
      
      const attachment = attachments[0];
      const filePath = path.join(
        process.cwd(),
        'uploads',
        'task-attachments',
        `task-${taskId}`,
        attachment.file_name
      );
      
      const fileExists = fs.existsSync(filePath);
      const fileSizeFormatted = formatFileSize(attachment.file_size);
      
      const response = {
        success: true,
        attachment: {
          ...attachment,
          file_exists: fileExists,
          file_size_formatted: fileSizeFormatted,
          download_url: `/api/download/task-attachments/${taskId}/${attachmentId}`,
          permissions: permission
        }
      };
      
      res.json(response);
      
    } catch (error) {
      console.error('❌ Info error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to get attachment info',
        message: error.message
      });
    }
  }
);

// 7. BULK DELETE ATTACHMENTS
router.post('/tasks/:taskId/attachments/bulk-delete',
  authenticateToken,
  async (req, res) => {
    let connection;
    try {
      const { taskId } = req.params;
      const { attachmentIds } = req.body;
      
      console.log('🗑️ Bulk delete request:', { taskId, attachmentIds });
      
      if (!taskId || !attachmentIds || !Array.isArray(attachmentIds) || attachmentIds.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Task ID and array of Attachment IDs are required'
        });
      }
      
      // Check task permission
      const taskPermission = await checkTaskPermission(req, taskId);
      if (!taskPermission.canAccess) {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to modify attachments for this task'
        });
      }
      
      connection = await req.companyPool.getConnection();
      await connection.beginTransaction();
      
      try {
        // Get all attachments to delete
        const placeholders = attachmentIds.map(() => '?').join(',');
        const [attachments] = await connection.execute(
          `SELECT * FROM task_attachments 
           WHERE id IN (${placeholders}) AND task_id = ? AND is_deleted = 0 
           FOR UPDATE`,
          [...attachmentIds, taskId]
        );
        
        if (attachments.length === 0) {
          await connection.rollback();
          await connection.release();
          return res.json({
            success: true,
            message: 'No attachments found to delete',
            deletedCount: 0
          });
        }
        
        const deletedAttachments = [];
        
        // Soft delete in database
        await connection.execute(
          `UPDATE task_attachments 
           SET is_deleted = 1, deleted_at = NOW() 
           WHERE id IN (${placeholders}) AND task_id = ?`,
          [...attachmentIds, taskId]
        );
        
        // Delete physical files
        for (const attachment of attachments) {
          const filePath = path.join(
            process.cwd(),
            'uploads',
            'task-attachments',
            `task-${taskId}`,
            attachment.file_name
          );
          
          let fileDeleted = false;
          if (fs.existsSync(filePath)) {
            try {
              fs.unlinkSync(filePath);
              fileDeleted = true;
              console.log(`🗑️ Deleted physical file: ${filePath}`);
            } catch (fileError) {
              console.error('❌ Error deleting physical file:', fileError);
            }
          }
          
          deletedAttachments.push({
            id: attachment.id,
            original_name: attachment.original_name,
            file_deleted: fileDeleted
          });
        }
        
        await connection.commit();
        await connection.release();
        
        console.log(`✅ Bulk deleted ${deletedAttachments.length} attachments from task ${taskId}`);
        
        res.json({
          success: true,
          message: `Successfully deleted ${deletedAttachments.length} attachment(s)`,
          deletedCount: deletedAttachments.length,
          deletedAttachments: deletedAttachments,
          taskId: taskId
        });
        
      } catch (error) {
        await connection.rollback();
        throw error;
      }
      
    } catch (error) {
      console.error('❌ Bulk delete error:', error);
      
      if (connection) {
        await connection.release();
      }
      
      res.status(500).json({
        success: false,
        error: 'Failed to bulk delete attachments',
        message: error.message
      });
    }
  }
);

// 8. HEALTH CHECK ENDPOINT
router.get('/health', async (req, res) => {
  try {
    // Test database connection
    const [result] = await req.companyPool.execute('SELECT 1 as test');
    
    // Check if table exists
    const [tables] = await req.companyPool.execute(
      `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES 
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'task_attachments'`
    );
    
    const tableExists = tables.length > 0;
    
    res.json({
      success: true,
      service: 'Task Attachments API',
      status: 'operational',
      database: 'connected',
      table_exists: tableExists,
      timestamp: new Date().toISOString(),
      endpoints: {
        upload: 'POST /tasks/:taskId/attachments/upload',
        list: 'GET /tasks/:taskId/attachments',
        download: 'GET /tasks/:taskId/attachments/:attachmentId/download',
        view: 'GET /tasks/:taskId/attachments/:attachmentId/view',
        delete: 'DELETE /tasks/:taskId/attachments/:attachmentId',
        info: 'GET /tasks/:taskId/attachments/:attachmentId/info',
        bulk_delete: 'POST /tasks/:taskId/attachments/bulk-delete'
      }
    });
    
  } catch (error) {
    console.error('❌ Health check error:', error);
    res.status(500).json({
      success: false,
      service: 'Task Attachments API',
      status: 'degraded',
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// 9. TEST UPLOAD ENDPOINT (for debugging)
router.post('/test-upload', 
  authenticateToken,
  upload.single('file'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          error: 'No file uploaded'
        });
      }
      
      console.log('🧪 Test upload successful:', {
        originalName: req.file.originalname,
        filename: req.file.filename,
        size: req.file.size,
        mimetype: req.file.mimetype,
        path: req.file.path
      });
      
      // Clean up test file
      if (fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      
      res.json({
        success: true,
        message: 'Test upload successful',
        file: {
          originalName: req.file.originalname,
          filename: req.file.filename,
          size: req.file.size,
          size_formatted: formatFileSize(req.file.size),
          mimetype: req.file.mimetype
        },
        user: {
          id: req.user.id,
          name: req.user.name
        }
      });
      
    } catch (error) {
      console.error('❌ Test upload error:', error);
      res.status(500).json({
        success: false,
        error: 'Test upload failed',
        message: error.message
      });
    }
  }
);

// 10. CREATE TASK ATTACHMENTS TABLE (if not exists)
router.post('/setup-table', async (req, res) => {
  try {
    const createTableSQL = `
      CREATE TABLE IF NOT EXISTS task_attachments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        task_id VARCHAR(50) NOT NULL,
        user_id VARCHAR(50) NOT NULL,
        user_name VARCHAR(100),
        file_name VARCHAR(255) NOT NULL,
        original_name VARCHAR(255) NOT NULL,
        file_size INT NOT NULL,
        file_type VARCHAR(100) NOT NULL,
        file_url VARCHAR(500),
        file_path VARCHAR(500),
        description TEXT,
        uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        is_deleted TINYINT(1) DEFAULT 0,
        deleted_at TIMESTAMP NULL,
        INDEX idx_task_id (task_id),
        INDEX idx_user_id (user_id),
        INDEX idx_is_deleted (is_deleted)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `;
    
    await req.companyPool.execute(createTableSQL);
    
    res.json({
      success: true,
      message: 'Task attachments table created/verified successfully'
    });
    
  } catch (error) {
    console.error('❌ Error creating table:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create table',
      message: error.message
    });
  }
});

export default router;
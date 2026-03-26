import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';
import archiver from 'archiver';

const router = express.Router();

// Network storage configuration - UPDATED FOR LINUX VPS
const UPLOADS_BASE_PATH = '/home/tasktracker/TaskTracker/backend/uploads';
const DOCUMENTS_PATH = path.join(UPLOADS_BASE_PATH, 'documents');
const WORK_PANEL_PATH = path.join(UPLOADS_BASE_PATH, 'work-panel');
const PROFILE_PHOTOS_PATH = path.join(UPLOADS_BASE_PATH, 'profile-photos');

// Ensure directories exist
const ensureDirectories = () => {
  [DOCUMENTS_PATH, WORK_PANEL_PATH, PROFILE_PHOTOS_PATH].forEach(dir => {
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        console.log(`✅ Created directory: ${dir}`);
      } catch (error) {
        console.error(`❌ Failed to create directory ${dir}:`, error.message);
      }
    }
  });
};

ensureDirectories();

// Configure multer for document uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const type = req.body.type || 'documents';
    let uploadPath = DOCUMENTS_PATH;
    
    if (type === 'work-panel') {
      uploadPath = WORK_PANEL_PATH;
    } else if (type === 'profile-photos') {
      uploadPath = PROFILE_PHOTOS_PATH;
    }
    
    if (!fs.existsSync(uploadPath)) {
      fs.mkdirSync(uploadPath, { recursive: true });
    }
    
    cb(null, uploadPath);
  },
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const randomString = Math.random().toString(36).substring(2, 9);
    const fileExtension = path.extname(file.originalname).toLowerCase();
    const filename = `${timestamp}_${randomString}${fileExtension}`;
    cb(null, filename);
  }
});

const fileFilter = (req, file, cb) => {
  const allowedMimes = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/gif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'application/zip',
    'application/x-rar-compressed'
  ];

  if (allowedMimes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type'), false);
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit
  }
});

// Apply middleware
router.use(switchCompanyDatabase);
router.use(authenticateToken);

// Get user's documents (for DocumentUpload component)
router.get('/my-documents', async (req, res) => {
  try {
    const userId = req.user.id;
    
    console.log(`📋 Fetching documents for user: ${userId}`);
    
    // Get user's document info from database
    const [users] = await req.companyPool.execute(
      `SELECT profile_photo_url, pan_card_url, aadhar_card_url,
              pan_card_number, aadhar_card_number, documents_updated_at
       FROM users WHERE id = ?`,
      [userId]
    );

    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = users[0];
    
    const documentData = {
      profile_photo: user.profile_photo_url,
      pan_card: user.pan_card_url,
      aadhar_card: user.aadhar_card_url,
      pan_card_number: user.pan_card_number,
      aadhar_card_number: user.aadhar_card_number,
      documents_updated_at: user.documents_updated_at
    };

    console.log(`✅ Found documents for user ${userId}:`, {
      profile_photo: !!user.profile_photo_url,
      pan_card: !!user.pan_card_url,
      aadhar_card: !!user.aadhar_card_url
    });

    res.json(documentData);

  } catch (error) {
    console.error('❌ Error fetching user documents:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch user documents',
      details: error.message 
    });
  }
});

// Upload user documents
router.post('/upload-user-documents', upload.fields([
  { name: 'profile_photo', maxCount: 1 },
  { name: 'pan_card', maxCount: 1 },
  { name: 'aadhar_card', maxCount: 1 }
]), async (req, res) => {
  try {
    const userId = req.user.id;
    const { pan_card_number, aadhar_card_number } = req.body;
    const files = req.files;

    console.log(`📤 Uploading documents for user: ${userId}`);
    console.log('Files received:', files ? Object.keys(files) : 'No files');

    // Validate PAN card number if provided
    if (pan_card_number && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan_card_number)) {
      return res.status(400).json({ error: 'Invalid PAN card number format' });
    }

    // Validate Aadhar card number if provided
    if (aadhar_card_number && !/^\d{12}$/.test(aadhar_card_number)) {
      return res.status(400).json({ error: 'Invalid Aadhar card number format' });
    }

    // Get current user data
    const [users] = await req.companyPool.execute(
      'SELECT * FROM users WHERE id = ?',
      [userId]
    );

    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const currentUser = users[0];
    const updates = [];
    const updateValues = [];

    // Process uploaded files and prepare updates
    if (files) {
      if (files.profile_photo) {
        updates.push('profile_photo_url = ?');
        updateValues.push(`/uploads/documents/${files.profile_photo[0].filename}`);
        console.log(`✅ Profile photo uploaded: ${files.profile_photo[0].filename}`);
      }
      
      if (files.pan_card) {
        updates.push('pan_card_url = ?');
        updateValues.push(`/uploads/documents/${files.pan_card[0].filename}`);
        console.log(`✅ PAN card uploaded: ${files.pan_card[0].filename}`);
      }
      
      if (files.aadhar_card) {
        updates.push('aadhar_card_url = ?');
        updateValues.push(`/uploads/documents/${files.aadhar_card[0].filename}`);
        console.log(`✅ Aadhar card uploaded: ${files.aadhar_card[0].filename}`);
      }
    }

    // Process document numbers (only for PAN and Aadhar)
    if (pan_card_number !== undefined) {
      updates.push('pan_card_number = ?');
      updateValues.push(pan_card_number || null);
    }

    if (aadhar_card_number !== undefined) {
      updates.push('aadhar_card_number = ?');
      updateValues.push(aadhar_card_number || null);
    }

    // Always update the documents_updated_at timestamp
    updates.push('documents_updated_at = NOW()');
    
    if (updates.length === 1) { // Only documents_updated_at will be updated
      return res.status(400).json({ error: 'No documents or document numbers provided' });
    }

    // Build and execute update query
    const updateQuery = `UPDATE users SET ${updates.join(', ')} WHERE id = ?`;
    updateValues.push(userId);

    await req.companyPool.execute(updateQuery, updateValues);

    // Get updated user data
    const [updatedUsers] = await req.companyPool.execute(
      `SELECT id, user_id, name, email, mobile, role, status, permissions,
              profile_photo_url, pan_card_url, aadhar_card_url,
              pan_card_number, aadhar_card_number, documents_updated_at,
              createdAt 
       FROM users WHERE id = ?`,
      [userId]
    );

    const updatedUser = updatedUsers[0];

    // Parse permissions
    let userPermissions = {
      canAccessTasks: true,
      canAccessMIS: true,
      canAccessLeave: true,
      canSubmitReports: true,
      canViewDashboard: true
    };

    if (updatedUser.permissions) {
      try {
        let parsed = updatedUser.permissions;
        if (typeof parsed === 'string') {
          parsed = JSON.parse(parsed);
          if (typeof parsed === 'string') {
            parsed = JSON.parse(parsed);
          }
        }
        userPermissions = { ...userPermissions, ...parsed };
      } catch (error) {
        console.error('Error parsing permissions:', error);
      }
    }

    console.log(`✅ Documents updated for user: ${updatedUser.name}`);

    res.json({
      success: true,
      message: 'Documents uploaded successfully',
      user: {
        id: updatedUser.id,
        userId: updatedUser.user_id,
        name: updatedUser.name,
        email: updatedUser.email,
        mobile: updatedUser.mobile,
        role: updatedUser.role,
        status: updatedUser.status,
        permissions: userPermissions,
        profile_photo_url: updatedUser.profile_photo_url,
        pan_card_url: updatedUser.pan_card_url,
        aadhar_card_url: updatedUser.aadhar_card_url,
        pan_card_number: updatedUser.pan_card_number,
        aadhar_card_number: updatedUser.aadhar_card_number,
        documents_updated_at: updatedUser.documents_updated_at,
        createdAt: updatedUser.createdAt
      }
    });

  } catch (error) {
    console.error('❌ Error uploading user documents:', error);
    
    // Clean up uploaded files if there was an error
    if (req.files) {
      Object.values(req.files).forEach(fileArray => {
        fileArray.forEach(file => {
          const filePath = path.join(DOCUMENTS_PATH, file.filename);
          if (fs.existsSync(filePath)) {
            try {
              fs.unlinkSync(filePath);
              console.log(`🗑️ Cleaned up file: ${file.filename}`);
            } catch (cleanupError) {
              console.error(`❌ Error cleaning up file: ${cleanupError.message}`);
            }
          }
        });
      });
    }
    
    res.status(500).json({ 
      success: false,
      error: 'Failed to upload documents',
      details: error.message,
      code: error.code
    });
  }
});

// Delete user document - FIXED VERSION
router.delete('/delete-user-document', async (req, res) => {
  let connection;
  try {
    const userId = req.user.id;
    const { document_type } = req.body;
    
    console.log(`🗑️ Deleting ${document_type} for user: ${userId}`);
    
    // Validate document type
    if (!document_type || !['profile_photo', 'pan_card', 'aadhar_card'].includes(document_type)) {
      return res.status(400).json({ 
        success: false,
        error: 'Invalid document type. Must be profile_photo, pan_card, or aadhar_card' 
      });
    }
    
    connection = await req.companyPool.getConnection();
    
    // Get current document URL based on document type
    let columnName;
    let numberColumnName = null;
    
    switch(document_type) {
      case 'profile_photo':
        columnName = 'profile_photo_url';
        // Profile photos don't have a number field
        break;
      case 'pan_card':
        columnName = 'pan_card_url';
        numberColumnName = 'pan_card_number';
        break;
      case 'aadhar_card':
        columnName = 'aadhar_card_url';
        numberColumnName = 'aadhar_card_number';
        break;
    }
    
    // Build SELECT query based on document type
    let selectQuery;
    let selectValues = [userId];
    
    if (numberColumnName) {
      selectQuery = `SELECT ${columnName}, ${numberColumnName} FROM users WHERE id = ?`;
    } else {
      selectQuery = `SELECT ${columnName} FROM users WHERE id = ?`;
    }
    
    console.log(`📝 Executing SELECT query: ${selectQuery}`);
    
    const [users] = await connection.execute(selectQuery, selectValues);
    
    if (users.length === 0) {
      await connection.release();
      return res.status(404).json({ 
        success: false,
        error: 'User not found' 
      });
    }
    
    const user = users[0];
    const documentUrl = user[columnName];
    
    console.log(`📄 Document URL to delete: ${documentUrl}`);
    
    // Delete the file from storage if it exists
    if (documentUrl) {
      try {
        const filename = path.basename(documentUrl);
        const filePath = path.join(DOCUMENTS_PATH, filename);
        
        console.log(`📁 Attempting to delete file: ${filePath}`);
        
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          console.log(`✅ Deleted file from storage: ${filename}`);
        } else {
          console.log(`⚠️ File not found in storage: ${filePath}`);
        }
      } catch (fileError) {
        console.error('❌ Error deleting file from storage:', fileError);
        // Continue with database update even if file deletion fails
      }
    }
    
    // Update database - clear document URL and number
    let updateQuery = '';
    let updateValues = [];
    
    if (document_type === 'profile_photo') {
      updateQuery = 'UPDATE users SET profile_photo_url = NULL, documents_updated_at = CURRENT_TIMESTAMP WHERE id = ?';
      updateValues = [userId];
    } else if (document_type === 'pan_card') {
      updateQuery = 'UPDATE users SET pan_card_url = NULL, pan_card_number = NULL, documents_updated_at = CURRENT_TIMESTAMP WHERE id = ?';
      updateValues = [userId];
    } else if (document_type === 'aadhar_card') {
      updateQuery = 'UPDATE users SET aadhar_card_url = NULL, aadhar_card_number = NULL, documents_updated_at = CURRENT_TIMESTAMP WHERE id = ?';
      updateValues = [userId];
    }
    
    console.log(`📝 Executing update query: ${updateQuery}`);
    
    const [result] = await connection.execute(updateQuery, updateValues);
    
    console.log(`📊 Update result: ${result.affectedRows} row(s) affected`);
    
    if (result.affectedRows === 0) {
      await connection.release();
      return res.status(500).json({ 
        success: false,
        error: 'Failed to update user record' 
      });
    }
    
    // Get updated user data
    const [updatedUsers] = await connection.execute(
      `SELECT id, user_id, name, email, mobile, role, status, permissions,
              profile_photo_url, pan_card_url, aadhar_card_url,
              pan_card_number, aadhar_card_number, documents_updated_at,
              createdAt 
       FROM users WHERE id = ?`,
      [userId]
    );
    
    await connection.release();
    
    if (updatedUsers.length === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'Updated user not found' 
      });
    }
    
    const updatedUser = updatedUsers[0];
    
    // Parse permissions
    let userPermissions = {
      canAccessTasks: true,
      canAccessMIS: true,
      canAccessLeave: true,
      canSubmitReports: true,
      canViewDashboard: true
    };
    
    if (updatedUser.permissions) {
      try {
        let parsed = updatedUser.permissions;
        if (typeof parsed === 'string') {
          parsed = JSON.parse(parsed);
          if (typeof parsed === 'string') {
            parsed = JSON.parse(parsed);
          }
        }
        userPermissions = { ...userPermissions, ...parsed };
      } catch (error) {
        console.error('Error parsing permissions:', error);
      }
    }
    
    console.log(`✅ ${document_type} deleted for user: ${updatedUser.name}`);
    
    res.json({
      success: true,
      message: `${document_type.replace('_', ' ')} deleted successfully`,
      user: {
        id: updatedUser.id,
        userId: updatedUser.user_id,
        name: updatedUser.name,
        email: updatedUser.email,
        mobile: updatedUser.mobile,
        role: updatedUser.role,
        status: updatedUser.status,
        permissions: userPermissions,
        profile_photo_url: updatedUser.profile_photo_url,
        pan_card_url: updatedUser.pan_card_url,
        aadhar_card_url: updatedUser.aadhar_card_url,
        pan_card_number: updatedUser.pan_card_number,
        aadhar_card_number: updatedUser.aadhar_card_number,
        documents_updated_at: updatedUser.documents_updated_at,
        createdAt: updatedUser.createdAt
      }
    });
    
  } catch (error) {
    console.error('❌ Error deleting user document:', error);
    if (connection) {
      await connection.release();
    }
    res.status(500).json({ 
      success: false,
      error: 'Failed to delete document',
      details: error.message,
      code: error.code
    });
  }
});

// Upload document
router.post('/upload', upload.single('file'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const type = req.body.type || 'documents';
    let urlPath = '/uploads/documents';
    
    if (type === 'work-panel') {
      urlPath = '/uploads/work-panel';
    } else if (type === 'profile-photos') {
      urlPath = '/uploads/profile-photos';
    }

    const fileUrl = `${urlPath}/${req.file.filename}`;
    
    console.log(`✅ Document uploaded: ${req.file.filename} to ${type}`);
    
    res.json({
      success: true,
      message: 'Document uploaded successfully',
      file: {
        filename: req.file.filename,
        originalname: req.file.originalname,
        mimetype: req.file.mimetype,
        size: req.file.size,
        url: fileUrl,
        path: req.file.path
      }
    });
  } catch (error) {
    console.error('❌ Error uploading document:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to upload document',
      details: error.message 
    });
  }
});

// Upload multiple documents
router.post('/upload-multiple', upload.array('files', 10), (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No files uploaded' });
    }

    const type = req.body.type || 'documents';
    let urlPath = '/uploads/documents';
    
    if (type === 'work-panel') {
      urlPath = '/uploads/work-panel';
    } else if (type === 'profile-photos') {
      urlPath = '/uploads/profile-photos';
    }

    const uploadedFiles = req.files.map(file => ({
      filename: file.filename,
      originalname: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
      url: `${urlPath}/${file.filename}`,
      path: file.path
    }));

    console.log(`✅ ${uploadedFiles.length} documents uploaded to ${type}`);
    
    res.json({
      success: true,
      message: 'Documents uploaded successfully',
      files: uploadedFiles,
      count: uploadedFiles.length
    });
  } catch (error) {
    console.error('❌ Error uploading multiple documents:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to upload documents',
      details: error.message 
    });
  }
});

// Get document info
router.get('/info/:filename', (req, res) => {
  try {
    const { filename } = req.params;
    const { type } = req.query;
    
    let filePath = path.join(DOCUMENTS_PATH, filename);
    
    if (type === 'work-panel') {
      filePath = path.join(WORK_PANEL_PATH, filename);
    } else if (type === 'profile-photos') {
      filePath = path.join(PROFILE_PHOTOS_PATH, filename);
    }

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    const stats = fs.statSync(filePath);
    const fileExtension = path.extname(filename).toLowerCase();
    
    res.json({
      success: true,
      file: {
        filename: filename,
        path: filePath,
        size: stats.size,
        created: stats.birthtime,
        modified: stats.mtime,
        extension: fileExtension,
        isFile: stats.isFile(),
        isDirectory: stats.isDirectory()
      }
    });
  } catch (error) {
    console.error('❌ Error getting document info:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to get document info',
      details: error.message 
    });
  }
});

// Download document
router.get('/download/:filename', (req, res) => {
  try {
    const { filename } = req.params;
    const { type } = req.query;
    
    let filePath = path.join(DOCUMENTS_PATH, filename);
    
    if (type === 'work-panel') {
      filePath = path.join(WORK_PANEL_PATH, filename);
    } else if (type === 'profile-photos') {
      filePath = path.join(PROFILE_PHOTOS_PATH, filename);
    }

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    // Set headers for file download
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'application/octet-stream');
    
    // Stream the file
    const fileStream = fs.createReadStream(filePath);
    fileStream.pipe(res);

    console.log(`✅ Document downloaded: ${filename}`);
    
  } catch (error) {
    console.error('❌ Error downloading document:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to download document',
      details: error.message 
    });
  }
});

// Download multiple documents as ZIP
router.post('/download-multiple', async (req, res) => {
  try {
    const { files } = req.body;
    
    if (!files || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'No files specified for download' });
    }

    // Check if all files exist
    const validFiles = [];
    const missingFiles = [];

    for (const fileInfo of files) {
      const { filename, type = 'documents' } = fileInfo;
      
      let filePath = path.join(DOCUMENTS_PATH, filename);
      if (type === 'work-panel') {
        filePath = path.join(WORK_PANEL_PATH, filename);
      } else if (type === 'profile-photos') {
        filePath = path.join(PROFILE_PHOTOS_PATH, filename);
      }

      if (fs.existsSync(filePath)) {
        validFiles.push({
          filename,
          path: filePath,
          type
        });
      } else {
        missingFiles.push(filename);
      }
    }

    if (validFiles.length === 0) {
      return res.status(404).json({ 
        error: 'No valid files found',
        missing: missingFiles 
      });
    }

    // Create ZIP filename
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const zipFilename = `documents_${timestamp}.zip`;

    // Set headers for ZIP download
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

    // Create archiver
    const archive = archiver('zip', {
      zlib: { level: 9 }
    });

    // Handle archive events
    archive.on('warning', (err) => {
      if (err.code === 'ENOENT') {
        console.warn('Archive warning:', err);
      } else {
        throw err;
      }
    });

    archive.on('error', (err) => {
      console.error('Archive error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to create archive', details: err.message });
      }
    });

    // Pipe archive to response
    archive.pipe(res);

    // Add each file to the archive
    validFiles.forEach(file => {
      archive.file(file.path, { name: file.filename });
    });

    // Finalize the archive
    archive.finalize();

    console.log(`✅ Created ZIP archive with ${validFiles.length} files`);

  } catch (error) {
    console.error('❌ Error creating ZIP archive:', error);
    if (!res.headersSent) {
      res.status(500).json({ 
        success: false,
        error: 'Failed to create ZIP archive',
        details: error.message 
      });
    }
  }
});

// List documents in directory
router.get('/list', (req, res) => {
  try {
    const { type, directory } = req.query;
    
    let listPath = DOCUMENTS_PATH;
    
    if (type === 'work-panel') {
      listPath = WORK_PANEL_PATH;
    } else if (type === 'profile-photos') {
      listPath = PROFILE_PHOTOS_PATH;
    }
    
    if (directory) {
      listPath = path.join(listPath, directory);
    }

    if (!fs.existsSync(listPath)) {
      return res.json({
        success: true,
        files: [],
        directories: [],
        path: listPath,
        message: 'Directory does not exist'
      });
    }

    const items = fs.readdirSync(listPath);
    const files = [];
    const directories = [];

    items.forEach(item => {
      const itemPath = path.join(listPath, item);
      const stats = fs.statSync(itemPath);
      
      if (stats.isDirectory()) {
        directories.push({
          name: item,
          path: itemPath,
          created: stats.birthtime,
          modified: stats.mtime
        });
      } else {
        files.push({
          filename: item,
          originalname: item,
          size: stats.size,
          created: stats.birthtime,
          modified: stats.mtime,
          url: `/uploads/${type}/${item}`,
          path: itemPath
        });
      }
    });

    res.json({
      success: true,
      path: listPath,
      files: files,
      directories: directories,
      count: {
        files: files.length,
        directories: directories.length,
        total: items.length
      }
    });

  } catch (error) {
    console.error('❌ Error listing documents:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to list documents',
      details: error.message 
    });
  }
});

// Delete document
router.delete('/delete/:filename', (req, res) => {
  try {
    const { filename } = req.params;
    const { type } = req.query;
    
    let filePath = path.join(DOCUMENTS_PATH, filename);
    
    if (type === 'work-panel') {
      filePath = path.join(WORK_PANEL_PATH, filename);
    } else if (type === 'profile-photos') {
      filePath = path.join(PROFILE_PHOTOS_PATH, filename);
    }

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    fs.unlinkSync(filePath);
    
    console.log(`✅ Document deleted: ${filename}`);
    
    res.json({
      success: true,
      message: 'Document deleted successfully',
      filename: filename,
      path: filePath
    });

  } catch (error) {
    console.error('❌ Error deleting document:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to delete document',
      details: error.message 
    });
  }
});

// Create directory
router.post('/directory', (req, res) => {
  try {
    const { name, type } = req.body;
    
    if (!name) {
      return res.status(400).json({ error: 'Directory name is required' });
    }

    let basePath = DOCUMENTS_PATH;
    
    if (type === 'work-panel') {
      basePath = WORK_PANEL_PATH;
    } else if (type === 'profile-photos') {
      basePath = PROFILE_PHOTOS_PATH;
    }

    const dirPath = path.join(basePath, name);
    
    if (fs.existsSync(dirPath)) {
      return res.status(400).json({ error: 'Directory already exists' });
    }

    fs.mkdirSync(dirPath, { recursive: true });
    
    console.log(`✅ Directory created: ${dirPath}`);
    
    res.json({
      success: true,
      message: 'Directory created successfully',
      name: name,
      path: dirPath
    });

  } catch (error) {
    console.error('❌ Error creating directory:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to create directory',
      details: error.message 
    });
  }
});

// Storage statistics
router.get('/storage-stats', (req, res) => {
  try {
    const getDirectorySize = (dirPath) => {
      let totalSize = 0;
      let fileCount = 0;
      let dirCount = 0;

      if (fs.existsSync(dirPath)) {
        const items = fs.readdirSync(dirPath);
        
        items.forEach(item => {
          const itemPath = path.join(dirPath, item);
          const stats = fs.statSync(itemPath);
          
          if (stats.isDirectory()) {
            dirCount++;
            const subDirStats = getDirectorySize(itemPath);
            totalSize += subDirStats.size;
            fileCount += subDirStats.fileCount;
            dirCount += subDirStats.dirCount;
          } else {
            fileCount++;
            totalSize += stats.size;
          }
        });
      }

      return { size: totalSize, fileCount, dirCount };
    };

    const documentsStats = getDirectorySize(DOCUMENTS_PATH);
    const workPanelStats = getDirectorySize(WORK_PANEL_PATH);
    const profilePhotosStats = getDirectorySize(PROFILE_PHOTOS_PATH);

    const totalSize = documentsStats.size + workPanelStats.size + profilePhotosStats.size;
    const totalFiles = documentsStats.fileCount + workPanelStats.fileCount + profilePhotosStats.fileCount;
    const totalDirs = documentsStats.dirCount + workPanelStats.dirCount + profilePhotosStats.dirCount;

    res.json({
      success: true,
      statistics: {
        total: {
          size: totalSize,
          sizeFormatted: formatBytes(totalSize),
          files: totalFiles,
          directories: totalDirs
        },
        documents: {
          path: DOCUMENTS_PATH,
          size: documentsStats.size,
          sizeFormatted: formatBytes(documentsStats.size),
          files: documentsStats.fileCount,
          directories: documentsStats.dirCount
        },
        workPanel: {
          path: WORK_PANEL_PATH,
          size: workPanelStats.size,
          sizeFormatted: formatBytes(workPanelStats.size),
          files: workPanelStats.fileCount,
          directories: workPanelStats.dirCount
        },
        profilePhotos: {
          path: PROFILE_PHOTOS_PATH,
          size: profilePhotosStats.size,
          sizeFormatted: formatBytes(profilePhotosStats.size),
          files: profilePhotosStats.fileCount,
          directories: profilePhotosStats.dirCount
        }
      },
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error getting storage stats:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to get storage statistics',
      details: error.message 
    });
  }
});

// Helper function to format bytes
function formatBytes(bytes, decimals = 2) {
  if (bytes === 0) return '0 Bytes';

  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];

  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

export default router;
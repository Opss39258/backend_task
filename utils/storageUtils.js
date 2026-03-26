import fs from 'fs';
import path from 'path';

// Network storage configuration - UPDATED FOR LINUX VPS
const UPLOADS_BASE_PATH = '/home/tasktracker/TaskTracker/backend/uploads';
const DOCUMENTS_PATH = path.join(UPLOADS_BASE_PATH, 'documents');
const WORK_PANEL_PATH = path.join(UPLOADS_BASE_PATH, 'work-panel');
const PROFILE_PHOTOS_PATH = path.join(UPLOADS_BASE_PATH, 'profile-photos');
const REPORTS_PATH = path.join(UPLOADS_BASE_PATH, 'reports');

// Ensure all directories exist
export const ensureDirectories = () => {
  const directories = [
    UPLOADS_BASE_PATH,
    DOCUMENTS_PATH,
    WORK_PANEL_PATH,
    PROFILE_PHOTOS_PATH,
    REPORTS_PATH
  ];
  
  directories.forEach(dir => {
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

// Get absolute file path from URL
export const getAbsoluteFilePath = (urlPath) => {
  if (!urlPath) return null;
  
  // Extract filename from URL
  const filename = path.basename(urlPath);
  
  // Determine which folder the file is in based on URL pattern
  if (urlPath.includes('/documents/')) {
    return path.join(DOCUMENTS_PATH, filename);
  } else if (urlPath.includes('/work-panel/')) {
    return path.join(WORK_PANEL_PATH, filename);
  } else if (urlPath.includes('/profile-photos/')) {
    return path.join(PROFILE_PHOTOS_PATH, filename);
  } else if (urlPath.includes('/reports/')) {
    return path.join(REPORTS_PATH, filename);
  } else {
    // Default to documents if path doesn't specify
    return path.join(DOCUMENTS_PATH, filename);
  }
};

// Get file URL from absolute path
export const getFileUrl = (absolutePath) => {
  if (!absolutePath) return null;
  
  if (absolutePath.includes(DOCUMENTS_PATH)) {
    const filename = path.basename(absolutePath);
    return `/uploads/documents/${filename}`;
  } else if (absolutePath.includes(WORK_PANEL_PATH)) {
    const filename = path.basename(absolutePath);
    return `/uploads/work-panel/${filename}`;
  } else if (absolutePath.includes(PROFILE_PHOTOS_PATH)) {
    const filename = path.basename(absolutePath);
    return `/uploads/profile-photos/${filename}`;
  } else if (absolutePath.includes(REPORTS_PATH)) {
    const filename = path.basename(absolutePath);
    return `/reports/${filename}`;
  }
  
  return null;
};

// Check if file exists in network storage
export const fileExists = (urlPath) => {
  const absolutePath = getAbsoluteFilePath(urlPath);
  return absolutePath && fs.existsSync(absolutePath);
};

// Save file to network storage
export const saveFile = (file, type = 'documents') => {
  try {
    let uploadPath = DOCUMENTS_PATH;
    
    if (type === 'work-panel') {
      uploadPath = WORK_PANEL_PATH;
    } else if (type === 'profile-photos') {
      uploadPath = PROFILE_PHOTOS_PATH;
    } else if (type === 'reports') {
      uploadPath = REPORTS_PATH;
    }
    
    if (!fs.existsSync(uploadPath)) {
      fs.mkdirSync(uploadPath, { recursive: true });
    }
    
    const timestamp = Date.now();
    const randomString = Math.random().toString(36).substring(2, 9);
    const fileExtension = path.extname(file.originalname).toLowerCase();
    const filename = `${timestamp}_${randomString}${fileExtension}`;
    const filePath = path.join(uploadPath, filename);
    
    fs.writeFileSync(filePath, file.buffer);
    
    let urlPath = '/uploads/documents';
    if (type === 'work-panel') urlPath = '/uploads/work-panel';
    if (type === 'profile-photos') urlPath = '/uploads/profile-photos';
    if (type === 'reports') urlPath = '/reports';
    
    const fileUrl = `${urlPath}/${filename}`;
    
    return {
      success: true,
      filename: filename,
      path: filePath,
      url: fileUrl,
      size: file.size,
      mimetype: file.mimetype
    };
  } catch (error) {
    console.error('❌ Error saving file to network storage:', error);
    return {
      success: false,
      error: error.message
    };
  }
};

// Delete file from network storage
export const deleteFile = (urlPath) => {
  try {
    const absolutePath = getAbsoluteFilePath(urlPath);
    
    if (!absolutePath || !fs.existsSync(absolutePath)) {
      return {
        success: false,
        error: 'File not found'
      };
    }
    
    fs.unlinkSync(absolutePath);
    
    return {
      success: true,
      message: 'File deleted successfully',
      path: absolutePath
    };
  } catch (error) {
    console.error('❌ Error deleting file from network storage:', error);
    return {
      success: false,
      error: error.message
    };
  }
};

// Get storage statistics
export const getStorageStats = () => {
  try {
    const getDirectoryStats = (dirPath) => {
      let totalSize = 0;
      let fileCount = 0;
      let dirCount = 0;

      if (fs.existsSync(dirPath)) {
        const items = fs.readdirSync(dirPath);
        
        items.forEach(item => {
          const itemPath = path.join(dirPath, item);
          try {
            const stats = fs.statSync(itemPath);
            
            if (stats.isDirectory()) {
              dirCount++;
              const subDirStats = getDirectoryStats(itemPath);
              totalSize += subDirStats.size;
              fileCount += subDirStats.fileCount;
              dirCount += subDirStats.dirCount;
            } else {
              fileCount++;
              totalSize += stats.size;
            }
          } catch (err) {
            console.error(`Error reading ${itemPath}:`, err.message);
          }
        });
      }

      return { size: totalSize, fileCount, dirCount };
    };

    const documentsStats = getDirectoryStats(DOCUMENTS_PATH);
    const workPanelStats = getDirectoryStats(WORK_PANEL_PATH);
    const profilePhotosStats = getDirectoryStats(PROFILE_PHOTOS_PATH);
    const reportsStats = getDirectoryStats(REPORTS_PATH);

    const totalSize = documentsStats.size + workPanelStats.size + profilePhotosStats.size + reportsStats.size;
    const totalFiles = documentsStats.fileCount + workPanelStats.fileCount + profilePhotosStats.fileCount + reportsStats.fileCount;
    const totalDirs = documentsStats.dirCount + workPanelStats.dirCount + profilePhotosStats.dirCount + reportsStats.dirCount;

    return {
      success: true,
      stats: {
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
        },
        reports: {
          path: REPORTS_PATH,
          size: reportsStats.size,
          sizeFormatted: formatBytes(reportsStats.size),
          files: reportsStats.fileCount,
          directories: reportsStats.dirCount
        }
      }
    };
  } catch (error) {
    console.error('❌ Error getting storage stats:', error);
    return {
      success: false,
      error: error.message
    };
  }
};

// Format bytes to human readable format
function formatBytes(bytes, decimals = 2) {
  if (bytes === 0) return '0 Bytes';

  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];

  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

// List files in directory
export const listFiles = (directory = '', type = 'documents') => {
  try {
    let basePath = DOCUMENTS_PATH;
    
    if (type === 'work-panel') {
      basePath = WORK_PANEL_PATH;
    } else if (type === 'profile-photos') {
      basePath = PROFILE_PHOTOS_PATH;
    } else if (type === 'reports') {
      basePath = REPORTS_PATH;
    }
    
    const dirPath = path.join(basePath, directory);
    
    if (!fs.existsSync(dirPath)) {
      return {
        success: false,
        error: 'Directory not found'
      };
    }

    const items = fs.readdirSync(dirPath);
    const files = [];
    const directories = [];

    items.forEach(item => {
      const itemPath = path.join(dirPath, item);
      try {
        const stats = fs.statSync(itemPath);
        
        if (stats.isDirectory()) {
          directories.push({
            name: item,
            path: itemPath,
            created: stats.birthtime,
            modified: stats.mtime
          });
        } else {
          let urlPath = '/uploads/documents';
          if (type === 'work-panel') urlPath = '/uploads/work-panel';
          if (type === 'profile-photos') urlPath = '/uploads/profile-photos';
          if (type === 'reports') urlPath = '/reports';
          
          const fileUrl = directory ? `${urlPath}/${directory}/${item}` : `${urlPath}/${item}`;
          
          files.push({
            name: item,
            filename: item,
            size: stats.size,
            sizeFormatted: formatBytes(stats.size),
            created: stats.birthtime,
            modified: stats.mtime,
            url: fileUrl,
            path: itemPath
          });
        }
      } catch (err) {
        console.error(`Error reading ${itemPath}:`, err.message);
      }
    });

    return {
      success: true,
      path: dirPath,
      files: files,
      directories: directories,
      count: {
        files: files.length,
        directories: directories.length,
        total: items.length
      }
    };
  } catch (error) {
    console.error('❌ Error listing files:', error);
    return {
      success: false,
      error: error.message
    };
  }
};

export default {
  ensureDirectories,
  getAbsoluteFilePath,
  getFileUrl,
  fileExists,
  saveFile,
  deleteFile,
  getStorageStats,
  listFiles
};
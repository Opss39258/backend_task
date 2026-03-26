import multer from 'multer';
import path from 'path';
import fs from 'fs';

// Network storage configuration - UPDATED FOR LINUX VPS
const UPLOADS_BASE_PATH = '/home/tasktracker/TaskTracker/backend/uploads';
const PROFILE_PHOTOS_PATH = path.join(UPLOADS_BASE_PATH, 'profile-photos');

// Ensure network upload directory exists
if (!fs.existsSync(PROFILE_PHOTOS_PATH)) {
  try {
    fs.mkdirSync(PROFILE_PHOTOS_PATH, { recursive: true });
    console.log(`✅ Created directory: ${PROFILE_PHOTOS_PATH}`);
  } catch (error) {
    console.error(`❌ Failed to create directory: ${error.message}`);
    
    // Fallback to local directory
    const fallbackPath = './uploads/profile-photos';
    if (!fs.existsSync(fallbackPath)) {
      fs.mkdirSync(fallbackPath, { recursive: true });
      console.log(`✅ Created local directory as fallback: ${fallbackPath}`);
    }
  }
}

// Configure multer for file upload
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // Use network path if available, otherwise fallback to local
    if (fs.existsSync(PROFILE_PHOTOS_PATH)) {
      cb(null, PROFILE_PHOTOS_PATH);
    } else {
      cb(null, './uploads/profile-photos');
    }
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, 'profile-' + uniqueSuffix + ext);
  }
});

// File filter
const fileFilter = (req, file, cb) => {
  if (file.mimetype.startsWith('image/')) {
    cb(null, true);
  } else {
    cb(new Error('Only image files are allowed!'), false);
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
  }
});

// Utility function to get file URL
const getFileUrl = (filename) => {
  if (!filename) return null;
  return `/uploads/profile-photos/${filename}`;
};

// Utility function to get absolute file path
const getAbsoluteFilePath = (filename) => {
  if (!filename) return null;
  
  // Try network path first
  const networkPath = path.join(PROFILE_PHOTOS_PATH, filename);
  if (fs.existsSync(networkPath)) {
    return networkPath;
  }
  
  // Fallback to local path
  const localPath = `./uploads/profile-photos/${filename}`;
  if (fs.existsSync(localPath)) {
    return localPath;
  }
  
  return null;
};

export default upload;
export { getFileUrl, getAbsoluteFilePath };
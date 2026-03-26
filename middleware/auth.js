// middleware/auth.js - UPDATED (just verify it's correct)
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'your-jwt-secret-key-change-in-production';

// Middleware to verify JWT token with user status check
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

  console.log('🔐 Auth Middleware - Token present:', !!token);

  if (!token) {
    console.log('❌ No token provided');
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, async (err, user) => {
    if (err) {
      console.log('❌ Token verification failed:', err.message);
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    
    try {
      // FIXED: Updated query to match actual database columns
      const [users] = await req.companyPool.execute(
        `SELECT id, user_id, name, email, mobile, role, status, permissions, 
                profile_photo_url, pan_card_url, aadhar_card_url, pan_card_number, aadhar_card_number,
                documents_updated_at, createdAt 
         FROM users WHERE id = ?`,
        [user.userId]
      );
      
      if (users.length === 0) {
        console.log('❌ User not found in database');
        return res.status(403).json({ error: 'User not found' });
      }
       
      const dbUser = users[0];
      
      // Check if user is active
      if (dbUser.status !== 'active') {
        console.log('❌ User account is inactive');
        return res.status(403).json({ 
          error: 'Your account has been deactivated. Please contact administrator.' 
        });
      }
      
      console.log('✅ Token verified - User:', { 
        id: dbUser.id, 
        name: dbUser.name, 
        status: dbUser.status 
      });
      
      // Merge token user with database user
      req.user = { 
        ...user, 
        id: dbUser.id,
        userId: dbUser.user_id,
        name: dbUser.name,
        email: dbUser.email,
        role: dbUser.role,
        status: dbUser.status,
        dbPermissions: dbUser.permissions,
        // Add document fields - FIXED: Use _url columns
        profile_photo_url: dbUser.profile_photo_url,
        pan_card_url: dbUser.pan_card_url,
        aadhar_card_url: dbUser.aadhar_card_url,
        pan_card_number: dbUser.pan_card_number,
        aadhar_card_number: dbUser.aadhar_card_number,
        documents_updated_at: dbUser.documents_updated_at
      };
      next();
    } catch (dbError) {
      console.error('❌ Database error during auth:', dbError);
      return res.status(500).json({ error: 'Authentication service unavailable' });
    }
  });
};

// Export as default
export default authenticateToken;
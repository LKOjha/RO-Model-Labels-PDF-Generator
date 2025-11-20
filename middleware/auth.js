// backend/middleware/auth.js
import jwt from 'jsonwebtoken';

export const verifyAdminToken = (req, res, next) => {
  try {
    // 1. Get header (Node automatically lowercases header keys)
    const authHeader = req.headers.authorization || req.headers.Authorization;
    if (!authHeader) {
      return res.status(401).json({ error: 'Authorization header missing' });
    }

    // 2. Ensure it starts with Bearer
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Malformed token header' });
    }

    // 3. Extract token part
    const token = authHeader.split(' ')[1];
    if (!token) {
      return res.status(401).json({ error: 'Token not found after Bearer' });
    }

    // 4. Verify token
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      console.warn('⚠️ JWT_SECRET not set in environment! Using fallback secret.');
    }

    const decoded = jwt.verify(token, jwtSecret || 'replace_this_with_a_secure_secret');
    req.admin = decoded;

    // 5. Continue
    next();
  } catch (err) {
    console.error('Token verification failed:', err.message);
    return res.status(403).json({ error: 'Invalid or expired token' });
  }
};

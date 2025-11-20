import express from 'express';
import 'dotenv/config';
import jwt from 'jsonwebtoken';

const router = express.Router();

/**
 * @route POST /api/auth/login
 * @description Handles developer/admin login using environment variables.
 * @access Public
 */
router.post('/login', (req, res) => {
  const { email, password } = req.body;

  const devEmail = process.env.DEV_ADMIN_EMAIL || 'admin@indwell.local';
  const devPass = process.env.DEV_ADMIN_PASS || 'admin123';
  const jwtSecret = process.env.JWT_SECRET || 'replace_this_with_a_secure_secret';

  if (email === devEmail && password === devPass) {
    // Generate JWT token
    const token = jwt.sign({ email }, jwtSecret, { expiresIn: '2h' });

    console.log(`Successful login for user: ${email}`);
    return res.json({ token });
  }

  console.warn(`Failed login attempt for email: ${email}`);
  return res.status(401).json({ error: 'Invalid credentials' });
});

export default router;

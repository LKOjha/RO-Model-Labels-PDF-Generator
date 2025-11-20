// src/server.js
import 'dotenv/config'; // Import and load dotenv config at the top
import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';

// Import route modules (assuming they are also using ES Modules)
import productsRoutes from './routes/products.js';
import authRoutes from './routes/auth.js';

const app = express();

// --- Middleware ---
app.use(cors());
app.use(express.json()); // Body parser for JSON requests

// --- Routes ---
// Use the imported router modules
app.use('/api/products', productsRoutes);
app.use('/api/auth', authRoutes);

// --- Database Connection ---
// Note: Mongoose options are mostly deprecated in v8+ and can often be omitted.
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/indwell_ro';

const connectDB = async () => {
    try {
        await mongoose.connect(MONGO_URI);
        console.log('MongoDB connected:', MONGO_URI);
    } catch (err) {
        console.error('MongoDB connection error:', err.message || err);
        // Exit process on failure
        process.exit(1); 
    }
};

// --- Health Route ---
app.get('/', (req, res) => res.send('Indwell RO API is running.'));

// --- Error Handler Middleware (MUST have all 4 arguments) ---
app.use((err, req, res, next) => {
    console.error('Unhandled Server Error:', err.stack);
    // Determine status code, default to 500
    const statusCode = err.status || 500;
    res.status(statusCode).json({ 
        error: err.message || 'Server error',
        details: process.env.NODE_ENV === 'development' ? err.stack : undefined 
    });
});

// --- Start Server ---
const PORT = process.env.PORT || 5000;

// Connect to DB and then start the server
connectDB().then(() => {
    app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });
});

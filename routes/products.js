// routes/products.js
import express from 'express';
import Product from '../src/models/Product.js';
import { verifyAdminToken } from '../middleware/auth.js';
import { customAlphabet } from 'nanoid';
import bwipjs from 'bwip-js';
import puppeteer from 'puppeteer';
import dayjs from 'dayjs';

const router = express.Router();

// Use numeric nanoid (6 digits)
const nanoid = customAlphabet('0123456789', 6);

// Helper function to handle common Mongoose errors
const handleMongooseError = (err, res) => {
    console.error('Mongoose Operation Error:', err.message);
    let statusCode = 500;
    let errorMessage = 'Server error during database operation.';

    if (err.name === 'ValidationError') {
        statusCode = 400; // Bad Request
        errorMessage = 'Validation failed: ' + err.message;
    } else if (err.code === 11000) {
        statusCode = 409; // Conflict (Duplicate key, e.g., serialNumber)
        errorMessage = 'Duplicate key error: Serial Number must be unique.';
    } else if (err.name === 'CastError') {
        statusCode = 404; // Not Found (often happens if an invalid ID format is used)
        errorMessage = 'Invalid ID format or resource not found.';
    }

    res.status(statusCode).json({ error: errorMessage, details: err.message });
};

// --- Helper: build a serial based on category and date ---
// Format: PREFIX + YYYYMMDD + '-' + 6digit
const buildSerialCandidate = (category) => {
    const prefix = category === 'RPA' ? 'RPA' : category === 'IWB' ? 'IWB' : 'GEN';
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, ''); // YYYYMMDD
    let suffix;
    try {
        suffix = nanoid(); // numeric 6-digit
    } catch (e) {
        // fallback
        suffix = Math.floor(Math.random() * 900000 + 100000).toString();
    }
    return `${prefix}${datePart}-${suffix}`; // <-- FIXED
};

// Ensures uniqueness by checking DB (limited attempts)
const generateUniqueSerial = async (category) => {
    const MAX_ATTEMPTS = 8;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const candidate = buildSerialCandidate(category);
        const exists = await Product.exists({ serialNumber: candidate });
        if (!exists) return candidate;
    }
    throw new Error('Could not generate a unique serial number. Try again.');
};

// Helper to escape HTML (very small sanitiser)
function escapeHtml(unsafe) {
    if (unsafe === null || unsafe === undefined) return '';
    return String(unsafe)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}

// ====================================================================
// 1. CREATE Product (POST /api/products)
// ====================================================================
router.post('/', verifyAdminToken, async (req, res) => {
    try {
        const {
            modelName,
            pcs,
            manufactureDate,
            mrp,
            serialNumber: clientSerial,
            note,
            configurations,
            category: clientCategory,
        } = req.body;

        if (!modelName || !pcs || (mrp === undefined || mrp === null)) {
            return res.status(400).json({ error: 'Missing required fields: modelName, pcs, or mrp.' });
        }

        const category = clientCategory && ['RPA', 'IWB'].includes(clientCategory) ? clientCategory : 'GEN';
        const manufacture = manufactureDate ? new Date(manufactureDate) : new Date();

        let finalSerial = clientSerial;
        if (!finalSerial) {
            finalSerial = await generateUniqueSerial(category);
        } else {
            const exists = await Product.exists({ serialNumber: finalSerial });
            if (exists) {
                return res.status(409).json({ error: 'Provided serialNumber already exists. Choose another or leave blank for auto-generation.' });
            }
        }

        const productData = {
            modelName,
            pcs: String(pcs),
            manufactureDate: manufacture,
            mrp: parseFloat(mrp),
            category,
            serialNumber: finalSerial,
            note: note || '',
            configurations: Array.isArray(configurations) ? configurations : (configurations ? [configurations] : []),
        };

        const product = new Product(productData);
        await product.save();

        return res.status(201).json(product);
    } catch (err) {
        handleMongooseError(err, res);
    }
});

// ====================================================================
// 2. LIST Products (GET /api/products)
// ====================================================================
router.get('/', async (req, res) => {
    try {
        const items = await Product.find().sort({ createdAt: -1 });
        res.json(items);
    } catch (err) {
        handleMongooseError(err, res);
    }
});

// ====================================================================
// 3. READ Single Product (GET /api/products/:id)
// ====================================================================
router.get('/:id', async (req, res) => {
    try {
        const product = await Product.findById(req.params.id);
        if (!product) return res.status(404).json({ error: 'Product not found.' });
        res.json(product);
    } catch (err) {
        handleMongooseError(err, res);
    }
});

// ====================================================================
// 4. UPDATE Product (PUT /api/products/:id)
// ====================================================================
router.put('/:id', verifyAdminToken, async (req, res) => {
    try {
        if (req.body.serialNumber) {
            const existing = await Product.findOne({ serialNumber: req.body.serialNumber, _id: { $ne: req.params.id } });
            if (existing) {
                return res.status(409).json({ error: 'serialNumber already in use by another product.' });
            }
        }

        if (req.body.manufactureDate) {
            req.body.manufactureDate = new Date(req.body.manufactureDate);
        }

        const product = await Product.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
        if (!product) return res.status(404).json({ error: 'Product not found for update.' });
        res.json(product);
    } catch (err) {
        handleMongooseError(err, res);
    }
});

// ====================================================================
// 5. DELETE Product (DELETE /api/products/:id)
// ====================================================================
router.delete('/:id', verifyAdminToken, async (req, res) => {
    try {
        const product = await Product.findByIdAndDelete(req.params.id);
        if (!product) return res.status(404).json({ error: 'Product not found for deletion.' });
        res.json({ message: 'Product deleted successfully', deletedProduct: product });
    } catch (err) {
        handleMongooseError(err, res);
    }
});

// ====================================================================
// 6. LABEL / PDF generation (GET /api/products/:id/label)
// ====================================================================
router.get('/:id/label', verifyAdminToken, async (req, res) => {
    let browser;
    try {
        const { id } = req.params;
        const sizeInches = Math.min(6, Math.max(1, parseFloat(req.query.size || req.query.sizeInches || 3)));
        const copies = Math.max(1, Number(req.query.copies || req.query.count || 1));
        const headerNotes = req.headers['x-additional-notes'] ? decodeURIComponent(req.headers['x-additional-notes']) : null;
        const notes = req.query.notes || headerNotes || '';

        const product = await Product.findById(id);
        if (!product) return res.status(404).json({ error: 'Product not found.' });

        // Build serial list
        const serials = [];
        serials.push(product.serialNumber);
        for (let i = 1; i < copies; i++) {
            const s = await generateUniqueSerial(product.category || 'GEN');
            serials.push(s);
        }

        // For double copies
        const labelEntries = [];
        for (const s of serials) {
            const base = {
                modelName: product.modelName || '',
                pcs: product.pcs || '',
                manufactureDate: product.manufactureDate
                    ? dayjs(product.manufactureDate).format('D/M/YYYY')
                    : '',
                configurations: Array.isArray(product.configurations)
                    ? product.configurations
                    : product.configurations
                    ? [product.configurations]
                    : [],
                mrp: product.mrp ?? '',
                note: notes || product.note || '',
            };

            // Push two identical labels for each serial (pair)
            labelEntries.push({ ...base, serial: s });
            labelEntries.push({ ...base, serial: s });
        }

        // Convert inches to mm
        const IN_TO_MM = 25.4;
        const labelWidthMm = parseFloat((sizeInches * IN_TO_MM).toFixed(2));
        const labelHeightMm = parseFloat((labelWidthMm * 0.72).toFixed(2));

        // Generate barcode images
        const barcodeBase64BySerial = {};
        await Promise.all(labelEntries.map(async (entry) => {
            try {
                const png = await bwipjs.toBuffer({
                    bcid: 'code128',
                    text: entry.serial || '',
                    scale: 3,
                    height: 10,
                    includetext: false,
                });
                barcodeBase64BySerial[entry.serial] = `data:image/png;base64,${png.toString('base64')}`; // <-- FIXED
            } catch (e) {
                console.warn('Barcode failed for', entry.serial, e);
                barcodeBase64BySerial[entry.serial] = '';
            }
        }));

        // Create card HTML blocks
        const cardHtmlBlocks = labelEntries.map((entry) => {
            const configsString = entry.configurations?.length ? entry.configurations.join(' + ') : '';
            const mrpDisplay = entry.mrp ? `₹ ${parseFloat(entry.mrp).toFixed(2)}/-` : '';
            const noteDisplay = entry.note ? `Notes: ${entry.note}` : '';

            return `
        <div class="card">
            <div class="header-section">
                <div class="model-name">${escapeHtml(entry.modelName)}</div>
            </div>
            <div class="details-section">
                <div class="detail-row"><span class="detail-label">PCS:</span><span class="detail-value">${escapeHtml(String(entry.pcs))} NOS</span></div>
                <div class="detail-row"><span class="detail-label">MFG Date:</span><span class="detail-value">${escapeHtml(entry.manufactureDate)}</span></div>
                ${configsString ? `<div class="detail-row"><span class="detail-label">Configuration:</span><span class="detail-value config-value">${escapeHtml(configsString)}</span></div>` : ''}
                ${mrpDisplay ? `<div class="detail-row">
                    <span class="detail-label">MRP:</span><span class="detail-value mrp-value">
                    ${escapeHtml(mrpDisplay)}
                    <div class="tax-note">(Includes all taxes)</div>
                    </span>
                    </div>` : ''}
                ${noteDisplay ? `<div class="detail-row"><span class="detail-label">Note:</span><span class="detail-value note-value">${escapeHtml(noteDisplay)}</span></div>` : ''}
            </div>
            <div class="barcode-section">
                ${barcodeBase64BySerial[entry.serial] ? `<img src="${barcodeBase64BySerial[entry.serial]}" alt="barcode" class="barcode-image" />` : ''}
                <div class="serial-barcode">${escapeHtml(entry.serial)}</div>
            </div>
            <div class="footer-section"></div>
        </div>`;
        });
    
        // Build final HTML
        const html = `
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Product Labels</title>
<style>
    @page {
        size: A4;
        margin: 10mm;
    }
    * { box-sizing: border-box; }
    body {
        font-family: Arial, sans-serif;
        margin: 0;
        padding: 0;
        -webkit-print-color-adjust: exact;
        background: #fff;
    }
    .labels-container {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-start;
        gap: 8mm 10mm;
        padding: 5mm;
    }
    .card {
        width: ${labelWidthMm}mm;
        height: ${labelHeightMm}mm;
        border: 1.2px solid #000;
        border-radius: 3px;
        padding: 3mm;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        page-break-inside: avoid;
        background: #fff;
        box-shadow: 0 0 1mm rgba(0,0,0,0.1);
    }
    .header-section {
        text-align: center;
        border-bottom: 1px solid #ccc;
        padding-bottom: 2mm;
        margin-bottom: 2mm;
    }
    .model-name { font-size: 12px; font-weight: bold; line-height: 1.2; }
    .serial-main { font-size: 10px; font-weight: bold; color: #333; }
    .details-section {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 1.2mm;
        margin-bottom: 2mm;
    }
    .detail-row {
        display: flex;
        font-size: 9px;
        line-height: 1.2;
    }
    .detail-label {
        font-weight: bold;
        width: 25mm;
        flex-shrink: 0;
    }
    .detail-value { flex: 1; word-break: break-word; }
    .config-value, .note-value { font-size: 8px; color: #555; }
    .mrp-value { font-weight: bold; color: #d00; font-size: 10px; }
    .barcode-section {
        text-align: center;
        border-top: 1px solid #ccc;
        padding-top: 2mm;
    }
    .barcode-image {
        max-width: 100%;
        height: 13mm;
        display: block;
        margin: 0 auto 1mm auto;
    }
    .serial-barcode {
        font-size: 9px;
        font-weight: bold;
        font-family: 'Courier New', monospace;
        letter-spacing: 0.4px;
    }
    .footer-section {
        text-align: center;
        margin-top: 1mm;
    }
    .tax-note {
        font-size: 7px;
        color: #666;
        font-style: italic;
    }
    @media print {
        body { margin: 0; padding: 0; }
        .labels-container { gap: 6mm 8mm; }
        .card { box-shadow: none; border: 1.2px solid #000 !important; }
    }
</style>
</head>
<body>
    <div class="labels-container">
        ${cardHtmlBlocks.join('')}
    </div>
</body>
</html>`;

        // Generate PDF
        browser = await puppeteer.launch({
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
            headless: true,
        });

        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: 'networkidle0' });
        await new Promise(resolve => setTimeout(resolve, 1000));

        const pdfBuffer = await page.pdf({
            format: 'A4',
            printBackground: true,
            margin: { top: '10mm', right: '10mm', bottom: '10mm', left: '10mm' },
        });

        await browser.close();

        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="product-label-${product.serialNumber}.pdf"`, // <-- FIXED to use template string
        });

        return res.send(pdfBuffer);

    } catch (err) {
        if (browser) await browser.close();
        console.error('PDF Generation Error:', err);
        return res.status(500).json({ error: 'Failed to generate PDF label', details: err.message });
    }
});

export default router;

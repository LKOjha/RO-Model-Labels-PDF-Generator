import mongoose from 'mongoose';

const productSchema = new mongoose.Schema(
  {
    // Model Name
    modelName: { type: String, required: true, trim: true },

    // Quantity or PCS (string)
    pcs: { type: String, required: true, trim: true },

    // Manufacturing Date (auto defaults to current date)
    manufactureDate: {
      type: Date,
      default: Date.now,
      required: true,
    },

    // MRP
    mrp: { type: Number, required: true, min: 0 },

    // Model Category (RPA or IWB)
    category: {
      type: String,
      enum: ['RPA', 'IWB'],
      required: true,
    },

    // Serial Number (unique and generated from category + date + unique id)
    serialNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },

    // Optional Note
    note: { type: String, trim: true },

    // Configurations (multi-select)
    configurations: {
      type: [String],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

const Product = mongoose.model('Product', productSchema);
export default Product;

const mongoose = require('mongoose');

// Starter-catalog topics an admin deleted. The catalog sync skips these.
module.exports = mongoose.model(
  'CatalogRemoval',
  new mongoose.Schema({ slug: { type: String, required: true, unique: true } }, { timestamps: true })
);

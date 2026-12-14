require('dotenv').config();

const mongoose = require('mongoose');
const app = require('./app');
const { startFreshnessJob } = require('./services/freshnessService');
const { syncCatalog } = require('./services/catalogSync');

for (const key of ['MONGO_URI', 'JWT_SECRET']) {
  if (!process.env[key]) {
    console.error(`Missing required env var ${key}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
}

const PORT = process.env.PORT || 5001;

mongoose.connect(process.env.MONGO_URI)
  .then(() => {
    console.log('MongoDB connected');
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
    syncCatalog()
      .then(({ topics, paths }) => {
        if (topics || paths) console.log(`[catalog] added ${topics} topic(s) and ${paths} draft path(s)`);
      })
      .catch((err) => console.error('[catalog] sync failed:', err.message))
      .finally(startFreshnessJob);
  })
  .catch((err) => {
    console.error('MongoDB connection error:', err);
    process.exit(1);
  });

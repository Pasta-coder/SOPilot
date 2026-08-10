require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const express = require('express');
const cors = require('cors');
const path = require('path');
const apiRoutes = require('./routes');
const { initCollections } = require('./qdrant');

const app = express();
const PORT = process.env.PORT || 3000;

// Ensure necessary API keys are present
const requiredKeys = ['RIME_API_KEY', 'GROQ_API_KEY', 'STT_API_KEY', 'EMBEDDING_API_KEY'];
for (const key of requiredKeys) {
  if (!process.env[key]) {
    console.error(`FATAL: Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

app.use(cors());
app.use(express.json());

// Serve the frontend
app.use(express.static(path.join(__dirname, '../frontend')));

app.use('/api', apiRoutes);

// Simple healthcheck
app.get('/health', (req, res) => {
  res.send('OK');
});

async function startServer() {
  await initCollections();
  
  app.listen(PORT, () => {
    console.log(`SOPilot Backend running on http://localhost:${PORT}`);
    console.log(`Frontend available at http://localhost:${PORT}/index.html`);
  });
}

startServer().catch(console.error);

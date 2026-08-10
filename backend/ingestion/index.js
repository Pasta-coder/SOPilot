require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const fs = require('fs');
const path = require('path');
const { qdrant, COLLECTIONS, VECTOR_SIZE } = require('../qdrant');
const { initCollections } = require('../qdrant');
const axios = require('axios');
const crypto = require('crypto');

const VOYAGE_DIMENSIONS = 1024;

// Parser for the markdown SOP format defined in synthetic-sop-example.md
function parseSop(markdown) {
  const chunks = [];
  const lines = markdown.split('\n');
  let currentStep = "Overview";
  let currentText = [];
  let currentRisk = "low";

  for (let line of lines) {
    if (line.startsWith('### ')) {
      if (currentText.length > 0) {
        const text = currentText.join('\n').trim();
        if (text) {
          chunks.push({ step_id: currentStep, text, risk_level: currentRisk });
        }
      }
      currentStep = line.replace('### ', '').trim();
      currentText = [];
      currentRisk = "low";
    } else if (line.match(/\*\(Risk Level: (.*?)\)\*/)) {
      const match = line.match(/\*\(Risk Level: (.*?)\)\*/);
      if (match) {
        currentRisk = match[1].toLowerCase();
      }
    } else {
      currentText.push(line);
    }
  }

  if (currentText.length > 0) {
    const text = currentText.join('\n').trim();
    if (text) {
      chunks.push({ step_id: currentStep, text, risk_level: currentRisk });
    }
  }

  return chunks;
}

async function ingestSop(workflowId, filePath) {
  console.log(`Reading SOP from ${filePath}...`);
  const content = fs.readFileSync(filePath, 'utf-8');

  console.log('Parsing SOP...');
  const chunks = parseSop(content).filter(c => c.text);

  console.log(`Found ${chunks.length} chunks. Embedding all in a single batch call...`);

  // Batch all texts into ONE Voyage AI call to avoid per-request rate limits
  const texts = chunks.map(c => c.text);
  const embResponse = await axios.post(
    'https://api.voyageai.com/v1/embeddings',
    { input: texts, model: 'voyage-3', output_dimension: VOYAGE_DIMENSIONS },
    { headers: { 'Authorization': `Bearer ${process.env.EMBEDDING_API_KEY}`, 'Content-Type': 'application/json' } }
  );
  const embeddings = embResponse.data.data;

  console.log(`Got ${embeddings.length} embeddings. Uploading to Qdrant...`);

  const points = chunks.map((chunk, i) => ({
    id: crypto.randomUUID(),
    vector: embeddings[i].embedding,
    payload: {
      workflow: workflowId,
      step_id: chunk.step_id,
      text: chunk.text,
      risk_level: chunk.risk_level,
      language: 'en',
      memory_type: 'knowledge',
      timestamp: new Date().toISOString()
    }
  }));

  await qdrant.upsert(COLLECTIONS.KNOWLEDGE, {
    wait: true,
    points
  });

  console.log(`✅ Ingestion complete! ${points.length} chunks uploaded to collection "${COLLECTIONS.KNOWLEDGE}".`);
}

// Allow running from CLI directly:  node backend/ingestion/index.js
if (require.main === module) {
  if (!process.env.EMBEDDING_API_KEY) {
    console.error('FATAL: EMBEDDING_API_KEY is missing. Set it in .env');
    process.exit(1);
  }
  if (!process.env.QDRANT_URL) {
    console.error('FATAL: QDRANT_URL is missing. Set it in .env');
    process.exit(1);
  }

  const workflow = 'synthetic-titration-v1';
  const fullPath = path.join(__dirname, '../../data/synthetic-sop-example.md');

  initCollections()
    .then(() => ingestSop(workflow, fullPath))
    .then(() => process.exit(0))
    .catch(err => {
      console.error('Ingestion failed:', err.response?.data || err.message || err);
      process.exit(1);
    });
}

module.exports = { ingestSop };

const fs = require('fs');
const pdfParse = require('pdf-parse');
const officeParser = require('officeparser');
const axios = require('axios');
const crypto = require('crypto');
const { insertKnowledge } = require('../qdrant');

const VOYAGE_DIMENSIONS = 1024;

// Simple chunker for raw text
function chunkText(text, maxChars = 1000) {
  const words = text.split(/\s+/);
  const chunks = [];
  let currentChunk = [];
  let currentLength = 0;

  for (const word of words) {
    if (currentLength + word.length > maxChars) {
      chunks.push(currentChunk.join(' '));
      currentChunk = [word];
      currentLength = word.length;
    } else {
      currentChunk.push(word);
      currentLength += word.length + 1;
    }
  }
  if (currentChunk.length > 0) {
    chunks.push(currentChunk.join(' '));
  }
  return chunks;
}

async function extractText(filePath, mimetype) {
  if (mimetype === 'application/pdf') {
    const dataBuffer = fs.readFileSync(filePath);
    const data = await pdfParse(dataBuffer);
    return data.text;
  } else if (
    mimetype === 'application/vnd.ms-powerpoint' ||
    mimetype === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    return new Promise((resolve, reject) => {
      officeParser.parseOffice(filePath, (data, err) => {
        if (err) return reject(err);
        resolve(data);
      });
    });
  } else {
    // Fallback to raw text (.md, .txt)
    return fs.readFileSync(filePath, 'utf-8');
  }
}

async function processUploadedDocument(filePath, mimetype, sessionId, workflow) {
  console.log(`Extracting text for session ${sessionId}...`);
  const text = await extractText(filePath, mimetype);
  
  if (!text || text.trim().length === 0) {
    throw new Error("No text could be extracted from the document.");
  }

  const textChunks = chunkText(text);
  console.log(`Extracted ${textChunks.length} chunks. Embedding...`);

  // Max batch size for Voyage is usually around 90-100 items. 
  // For simplicity, we assume documents aren't massive, or we chunk the batch if needed.
  // We'll batch in sizes of 50.
  const embeddings = [];
  for (let i = 0; i < textChunks.length; i += 50) {
    const batch = textChunks.slice(i, i + 50);
    const embResponse = await axios.post(
      'https://api.voyageai.com/v1/embeddings',
      { input: batch, model: 'voyage-3', output_dimension: VOYAGE_DIMENSIONS },
      { headers: { 'Authorization': `Bearer ${process.env.EMBEDDING_API_KEY}`, 'Content-Type': 'application/json' } }
    );
    embeddings.push(...embResponse.data.data.map(d => d.embedding));
  }

  console.log(`Got embeddings. Uploading to Qdrant for session ${sessionId}...`);

  const points = textChunks.map((textChunk, i) => ({
    id: crypto.randomUUID(),
    vector: embeddings[i],
    payload: {
      workflow: workflow,
      session_id: sessionId, // <== Isolated Context
      step_id: `DocChunk-${i}`,
      text: textChunk,
      risk_level: 'low',
      memory_type: 'knowledge',
      timestamp: new Date().toISOString()
    }
  }));

  await insertKnowledge(points);
  console.log(`Inserted ${points.length} chunks into Qdrant for session ${sessionId}.`);
}

module.exports = { processUploadedDocument };

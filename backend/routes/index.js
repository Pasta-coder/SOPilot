const express = require('express');
const multer = require('multer');
const { createClient } = require('@deepgram/sdk');
const { processUserUtterance } = require('../deviation-logic');
const { queryTaskState } = require('../qdrant');
const { processUploadedDocument } = require('../ingestion/dynamic');

const router = express.Router();
const upload = multer({ dest: 'uploads/' });
const deepgram = createClient(process.env.STT_API_KEY);

// In-memory simple session mapping for MVP
const sessions = {}; 

router.post('/session', (req, res) => {
  const { workflow } = req.body;
  if (!workflow) return res.status(400).json({ error: "workflow is required" });
  
  const sessionId = require('crypto').randomUUID();
  const userId = `user-${Date.now()}`;
  sessions[sessionId] = { userId, workflow };
  
  res.json({ session_id: sessionId });
});

router.post('/query', upload.single('audio'), async (req, res) => {
  const { session_id, transcript } = req.body;
  
  if (!session_id || !sessions[session_id]) {
    return res.status(400).json({ error: "Invalid or missing session_id" });
  }

  const { userId, workflow } = sessions[session_id];
  let finalTranscript = transcript;

  try {
    // If audio file was uploaded, use Deepgram to transcribe it
    if (req.file) {
      const fs = require('fs');
      const audioBuffer = fs.readFileSync(req.file.path);
      
      const { result, error } = await deepgram.listen.prerecorded.transcribeFile(
        audioBuffer,
        { model: 'nova-2', smart_format: true }
      );
      
      if (error) {
        throw error;
      }
      
      finalTranscript = result.results.channels[0].alternatives[0].transcript;
      
      // cleanup uploaded file
      fs.unlinkSync(req.file.path);
    }
    
    if (!finalTranscript || finalTranscript === 'dummy') {
      return res.status(400).json({ error: "Missing audio or transcript" });
    }

    const customDocSessionId = sessions[session_id].hasCustomDoc ? session_id : null;
    const result = await processUserUtterance(userId, workflow, finalTranscript, customDocSessionId);
    res.json(result);
  } catch (err) {
    console.error("Error processing query:", err);
    res.status(500).json({ error: "Internal server error", detail: err.message });
  }
});

router.post('/upload-document', upload.single('document'), async (req, res) => {
  const { session_id } = req.body;
  if (!session_id || !sessions[session_id]) {
    return res.status(400).json({ error: "Invalid or missing session_id" });
  }

  if (!req.file) {
    return res.status(400).json({ error: "No document provided" });
  }

  const { workflow } = sessions[session_id];
  
  try {
    await processUploadedDocument(req.file.path, req.file.mimetype, session_id, workflow);
    
    // cleanup
    const fs = require('fs');
    fs.unlinkSync(req.file.path);
    
    // Mark the session as having a custom document
    sessions[session_id].hasCustomDoc = true;

    res.json({ success: true, message: "Document processed and indexed successfully" });
  } catch (err) {
    console.error("Error processing document:", err);
    res.status(500).json({ error: "Failed to process document", detail: err.message });
  }
});

router.get('/task-state/:session_id', async (req, res) => {
  const { session_id } = req.params;
  if (!session_id || !sessions[session_id]) {
    return res.status(400).json({ error: "Invalid session_id" });
  }
  
  const { userId, workflow } = sessions[session_id];
  try {
    const taskState = await queryTaskState(userId, workflow);
    res.json({ current_step: taskState ? taskState.step_id : null });
  } catch(e) {
    res.status(500).json({ error: "Failed to fetch task state" });
  }
});

module.exports = router;

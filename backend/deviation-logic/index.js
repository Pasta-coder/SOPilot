const Groq = require('groq-sdk');
const axios = require('axios');
const { querySopKnowledge, queryTaskState, updateTaskState } = require('../qdrant');

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY,
});

const VOYAGE_DIMENSIONS = 1024;

// Helper to get embeddings via Voyage AI
async function getEmbedding(text) {
  const response = await axios.post(
    'https://api.voyageai.com/v1/embeddings',
    { input: [text], model: 'voyage-3', output_dimension: VOYAGE_DIMENSIONS },
    { headers: { 'Authorization': `Bearer ${process.env.EMBEDDING_API_KEY}`, 'Content-Type': 'application/json' } }
  );
  return response.data.data[0].embedding;
}

// Helper to generate speech using Rime Mist v3
// Returns a base64 encoded mp3 string
async function generateSpeech(text, riskLevel) {
  // Adjust speed based on risk level (FR-8)
  // Lower speedAlpha = slower speech. High-risk answers are spoken more deliberately.
  const speedAlpha = riskLevel === 'high' ? 0.85 : riskLevel === 'medium' ? 0.95 : 1.0;

  const response = await axios.post(
    'https://users.rime.ai/v1/rime-tts',
    {
      text,
      speaker: 'grove',
      modelId: 'mistv3',
      speedAlpha,
    },
    {
      headers: {
        'Authorization': `Bearer ${process.env.RIME_API_KEY}`,
        'Content-Type': 'application/json',
        'Accept': 'audio/mp3',
      },
      responseType: 'arraybuffer', // binary audio data
    }
  );

  // Convert raw audio bytes to base64 for easy transport to frontend
  const audioBase64 = Buffer.from(response.data).toString('base64');
  return audioBase64;
}

async function processUserUtterance(userId, workflow, transcript, customDocSessionId = null) {
  console.log(`[Orchestrator] Processing: "${transcript}" for user=${userId}, workflow=${workflow}, customDoc=${!!customDocSessionId}`);
  const timings = {};
  let t0;

  // 1. Get embedding for the user utterance
  t0 = Date.now();
  const vector = await getEmbedding(transcript);
  timings.embedding_ms = Date.now() - t0;

  // 2. Fetch context from Qdrant
  t0 = Date.now();
  const taskState = await queryTaskState(userId, workflow);
  const currentStepId = taskState ? taskState.step_id : "Not started / Unknown";

  const sopResults = await querySopKnowledge(workflow, vector, 3, customDocSessionId);
  timings.qdrant_ms = Date.now() - t0;

  const relevantSopText = sopResults.map(r => `[Step: ${r.payload.step_id}, Risk: ${r.payload.risk_level}]\n${r.payload.text}`).join("\n\n");

  // 3. Prompt LLM to determine deviation and draft answer
  t0 = Date.now();
  const prompt = `You are SOPilot, a hands-free lab assistant.
The user is working on workflow: ${workflow}.
Current known step: ${currentStepId}

Retrieved SOP Knowledge:
${relevantSopText}

User says: "${transcript}"

Task:
1. Determine if the user's utterance implies they deviated from the expected procedure (e.g. they skipped a step, spilled something).
2. If there is a clear deviation, look at the SOP Knowledge for contingency guidance.
   - If the contingency risk level is "high", recommend stopping and escalating to a human supervisor based ON THE SOP GUIDANCE.
   - If "low/medium", give the retrieved guidance.
3. If it's a normal question or ambiguous, answer it clearly based ONLY on the SOP Knowledge.
4. Draft a concise, spoken-friendly answer (short sentences, no formatting) because it will be read aloud.
5. Identify the new "current_step" the user is likely on after this turn.

Return your response in JSON format exactly like this:
{
  "answer_text": "The spoken answer here.",
  "risk_level": "low|medium|high",
  "new_current_step": "Step X"
}`;

  const chatCompletion = await groq.chat.completions.create({
    model: 'llama-3.3-70b-versatile',
    messages: [
      { role: 'system', content: 'You are a precise laboratory voice assistant. Only output valid JSON.' },
      { role: 'user', content: prompt }
    ],
    temperature: 0,
    max_tokens: 300,
    response_format: { type: 'json_object' },
  });
  timings.llm_ms = Date.now() - t0;

  const responseText = chatCompletion.choices[0].message.content;

  let llmResult;
  try {
    llmResult = JSON.parse(responseText);
  } catch(e) {
    console.error("Failed to parse LLM JSON:", responseText);
    llmResult = {
      answer_text: "I'm sorry, I encountered an error processing that. Please ask again.",
      risk_level: "low",
      new_current_step: currentStepId
    };
  }

  // 4. Update task state in Qdrant
  if (llmResult.new_current_step && llmResult.new_current_step !== currentStepId) {
    await updateTaskState(userId, workflow, llmResult.new_current_step);
  }

  // 5. Generate TTS via Rime
  t0 = Date.now();
  let audioBase64 = null;
  try {
    audioBase64 = await generateSpeech(llmResult.answer_text, llmResult.risk_level);
  } catch(e) {
    console.error("Error generating speech with Rime:", e?.response?.status, e?.response?.data ? Buffer.from(e.response.data).toString() : e.message);
  }
  timings.tts_ms = Date.now() - t0;

  console.log(`[Orchestrator] Timings:`, timings);

  return {
    transcript,
    answer_text: llmResult.answer_text,
    audioBase64,
    current_step: llmResult.new_current_step,
    timings
  };
}

module.exports = {
  processUserUtterance,
  VOYAGE_DIMENSIONS
};

# Architecture

SOPilot relies on an end-to-end multi-agent Voice AI pipeline with a ~3 second total latency loop.

## The Pipeline

1. **Voice Activity Detection (VAD)**
   - The frontend (`app.js`) uses the browser's `AudioContext` and `AnalyserNode` to continuously monitor microphone volume.
   - When a user speaks, it captures a `.webm` audio blob. When silence is detected for 1.5s, the blob is sent to the backend.

2. **Speech-to-Text (Deepgram)**
   - The audio file is sent to Deepgram (using the `nova-2` model).
   - Returns a highly accurate text transcript.

3. **Dynamic Ingestion & Context Retrieval (Voyage AI & Qdrant)**
   - **Ingestion:** When a user uploads a document (PDF, PPT, MD), it is parsed, chunked, and embedded using **Voyage AI (voyage-3)**. The vectors are stored in **Qdrant Cloud** and tagged with a `session_id`.
   - **Retrieval:** The user's voice transcript is embedded. Qdrant performs a semantic search against the vector database, strictly filtered by the current user's `session_id`, returning the exact paragraphs needed to answer the question.

4. **Reasoning & Deviation Detection (Groq LLM)**
   - The retrieved context, current task state, and user transcript are sent to **Groq (`llama-3.3-70b-versatile`)**.
   - The LLM orchestrates the response using structured JSON output. It identifies the user's intent (e.g., asking a question vs. reporting a deviation). If a deviation is reported, it flags the severity and prescribes corrective action.

5. **Text-to-Speech (Rime AI)**
   - The LLM's conversational text response is sent to **Rime AI (Mist v3 model)**.
   - It generates ultra-realistic, low-latency conversational audio.

6. **Playback & State Loop**
   - The frontend plays the `.mp3` audio back to the user. 
   - The system state (current step) is updated in Qdrant via deterministic md5 hashing to ensure the agent remembers the user's progress for the next voice query.

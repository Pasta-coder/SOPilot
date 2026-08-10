# Local Setup Guide

## Prerequisites
- Node.js (v22+)
- API Keys for the following services:
  - Deepgram (Speech-to-text)
  - Voyage AI (Embeddings)
  - Qdrant Cloud (Vector DB URL & API Key)
  - Groq (LLM)
  - Rime AI (Text-to-speech)

## Installation

1. **Clone the repository and navigate to the backend:**
   ```bash
   cd backend
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment Variables:**
   Create a `.env` file in the root directory (or `backend/`) with the following keys:
   ```env
   RIME_API_KEY=your_rime_key
   STT_API_KEY=your_deepgram_key
   QDRANT_URL=your_qdrant_cluster_url
   QDRANT_API_KEY=your_qdrant_key
   EMBEDDING_API_KEY=your_voyage_key
   GROQ_API_KEY=your_groq_key
   PORT=3000
   ```

4. **Run the server:**
   ```bash
   node server.js
   ```

5. **Access the application:**
   Open your browser and navigate to `http://localhost:3000/index.html`.

6. **Start Testing:**
   Click "Enable Hands-Free Mode" in the UI, upload a document (PDF, PPT, or MD), and begin speaking to your AI copilot!

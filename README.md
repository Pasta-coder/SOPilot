# SOPilot 🧪🎙️

SOPilot is a 100% hands-free Voice AI assistant designed specifically for laboratory environments. It acts as an interactive copilot for standard operating procedures (SOPs). Lab technicians can ask questions, verify steps, and report deviations entirely by voice, allowing them to keep their hands on their work and free from contamination.

## Features
- **Hands-Free Voice Activity Detection (VAD):** Automatically detects when you start and stop speaking.
- **Dynamic Knowledge Ingestion:** Upload any `.md`, `.pdf`, or `.ppt` file to instantly use it as the ground truth for your session.
- **Deviation Management:** The AI detects when you've made a mistake (e.g., spilling a reagent) and instantly provides corrective actions based on the uploaded SOP.
- **State Tracking:** Remembers your progress through the lab procedure.

## Tech Stack
- **Frontend:** Vanilla JS + HTML + CSS (Web Audio API for VAD)
- **Backend:** Node.js, Express
- **Speech-to-Text (STT):** Deepgram (Nova-2)
- **Embeddings:** Voyage AI (voyage-3)
- **Vector Database:** Qdrant Cloud
- **LLM Orchestration:** Groq (llama-3.3-70b-versatile)
- **Text-to-Speech (TTS):** Rime AI (Mist v3)

See [Setup Guide](./setup.md) for installation instructions, [Architecture](./architecture.md) for a deep dive into the system design, and [Contributors](./contributors.md) for the team behind the project.

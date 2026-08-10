const API_BASE = '/api';

let sessionId = null;
let mediaRecorder = null;
let audioChunks = [];
let audioContext = null;
let analyser = null;
let microphone = null;

// VAD State
let isListening = false; // Is the VAD active?
let isRecording = false; // Are we actively recording speech?
let silenceStart = null;
const SILENCE_THRESHOLD = 5; // Volume threshold (0-255)
const SILENCE_DURATION_MS = 1500; // How long to wait in silence before stopping
const MIN_SPEECH_MS = 500; // Minimum duration of speech to consider valid
let speechStart = null;

let vadFrameId = null;

const enableBtn = document.getElementById('enable-btn');
const statusText = document.getElementById('status-text');
const statusIndicator = document.querySelector('.status-indicator');
const currentStepEl = document.getElementById('current-step');
const transcriptLog = document.getElementById('transcript-log');
const audioPlayback = document.getElementById('audio-playback');

const docUpload = document.getElementById('doc-upload');
const uploadBtn = document.getElementById('upload-btn');
const uploadStatus = document.getElementById('upload-status');

uploadBtn.addEventListener('click', async () => {
    if (!sessionId) await initSession();
    const file = docUpload.files[0];
    if (!file) return;

    uploadStatus.textContent = "Uploading and parsing...";
    uploadStatus.style.color = "blue";
    uploadBtn.disabled = true;

    const formData = new FormData();
    formData.append('session_id', sessionId);
    formData.append('document', file);

    try {
        const res = await fetch(`${API_BASE}/upload-document`, {
            method: 'POST',
            body: formData
        });
        const data = await res.json();
        if (data.success) {
            uploadStatus.textContent = "✅ Document ready! Copilot will now use this context.";
            uploadStatus.style.color = "green";
        } else {
            throw new Error(data.error);
        }
    } catch (e) {
        uploadStatus.textContent = "❌ Failed to upload document.";
        uploadStatus.style.color = "red";
        console.error(e);
    } finally {
        uploadBtn.disabled = false;
    }
});

async function initSession() {
    try {
        const res = await fetch(`${API_BASE}/session`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ workflow: 'synthetic-titration-v1' })
        });
        const data = await res.json();
        sessionId = data.session_id;
        console.log("Session initialized:", sessionId);
    } catch (e) {
        console.error("Failed to initialize session:", e);
        setStatus('Error: Cannot connect to server', 'error');
    }
}

function setStatus(text, state) {
    statusText.textContent = text;
    statusIndicator.className = 'status-indicator';
    if (state) statusIndicator.classList.add(state);
}

function addLog(text, sender, riskLevel = 'low') {
    const div = document.createElement('div');
    div.className = `log-entry ${sender}`;
    if (sender === 'assistant' && riskLevel === 'high') {
        div.classList.add('high-risk');
    }
    div.textContent = text;
    transcriptLog.appendChild(div);
    transcriptLog.scrollTop = transcriptLog.scrollHeight;
}

async function startHandsFree() {
    if (!sessionId) await initSession();

    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        
        // Setup AudioContext for VAD
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.2;
        
        microphone = audioContext.createMediaStreamSource(stream);
        microphone.connect(analyser);
        
        mediaRecorder = new MediaRecorder(stream);
        mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) audioChunks.push(e.data);
        };
        mediaRecorder.onstop = processAudio;

        enableBtn.style.display = 'none';
        resumeListening();

    } catch (e) {
        console.error("Mic access denied:", e);
        setStatus('Microphone access required', 'error');
    }
}

function resumeListening() {
    isListening = true;
    isRecording = false;
    audioChunks = [];
    setStatus('Listening for your voice...', '');
    monitorVAD();
}

function pauseListening() {
    isListening = false;
    if (vadFrameId) {
        cancelAnimationFrame(vadFrameId);
        vadFrameId = null;
    }
    if (isRecording) {
        mediaRecorder.stop();
        isRecording = false;
    }
}

function monitorVAD() {
    if (!isListening) return;

    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(dataArray);
    
    // Calculate average volume
    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) {
        sum += dataArray[i];
    }
    const volume = sum / dataArray.length;

    const now = Date.now();

    if (volume > SILENCE_THRESHOLD) {
        // We hear speech
        silenceStart = null;
        if (!isRecording) {
            console.log("Speech detected, starting recording...");
            isRecording = true;
            speechStart = now;
            audioChunks = [];
            mediaRecorder.start();
            setStatus('Recording...', 'recording');
        }
    } else {
        // We hear silence
        if (isRecording) {
            if (!silenceStart) {
                silenceStart = now;
            } else if (now - silenceStart > SILENCE_DURATION_MS) {
                // Silence has lasted long enough
                const speechDuration = now - silenceStart - speechStart;
                console.log("Silence detected, stopping recording...");
                
                isRecording = false;
                mediaRecorder.stop(); // Triggers processAudio
                
                // If it was just a tiny noise, we might abort and resume listening in processAudio
            }
        }
    }

    vadFrameId = requestAnimationFrame(monitorVAD);
}

async function processAudio() {
    // We arrive here after mediaRecorder.stop()
    pauseListening(); // pause until we finish processing and playing audio

    if (audioChunks.length === 0) {
        resumeListening();
        return;
    }
    
    const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });
    audioChunks = [];
    
    // Very short audio usually means background noise, ignore it
    if (audioBlob.size < 5000) {
        console.log("Audio chunk too small, ignoring noise.");
        resumeListening();
        return;
    }
    
    setStatus('Processing audio...', 'processing');

    const formData = new FormData();
    formData.append('session_id', sessionId);
    formData.append('audio', audioBlob, 'recording.webm');
    
    try {
        const res = await fetch(`${API_BASE}/query`, {
            method: 'POST',
            body: formData
        });
        
        if (!res.ok) throw new Error("API request failed");
        
        const data = await res.json();
        
        addLog(data.transcript, 'user');
        addLog(data.answer_text, 'assistant', data.risk_level);
        
        if (data.current_step) {
            currentStepEl.textContent = data.current_step;
        }

        if (data.audioBase64) {
            setStatus('Speaking...', 'processing');
            const audioUrl = `data:audio/mp3;base64,${data.audioBase64}`;
            audioPlayback.src = audioUrl;
            
            // Wait for audio to finish before listening again
            audioPlayback.onended = () => {
                resumeListening();
            };
            audioPlayback.play();
        } else {
            // No audio returned, resume listening immediately
            resumeListening();
        }

    } catch (e) {
        console.error("Query failed:", e);
        setStatus('Error processing request', 'error');
        addLog("Sorry, an error occurred while processing.", 'assistant');
        setTimeout(() => resumeListening(), 2000);
    }
}

enableBtn.addEventListener('click', () => {
    startHandsFree();
});

// Init on load
initSession();

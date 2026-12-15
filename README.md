# NSP-text-best-agent

NSP is a personal desktop assistant with typed chat, offline voice and an animated 3D face.

No paid API, subscription or API key is required. The software runs on your computer. Initial downloads can use several GB of data. Ordinary internet, electricity and hardware costs still apply. See [CREDITS.txt](CREDITS.txt) for third-party licenses, especially the non-commercial sample avatar.

## First start while online

1. Extract the entire ZIP to a writable folder. Install Python 3.11 with pip and venv. On Windows select “Add Python to PATH”. On Ubuntu install python3-venv if missing.
2. For conversational AI, install Ollama from https://ollama.com/download and start it. Run `ollama pull llama3.2:1b` in a terminal. On Linux, if connection fails, start `ollama serve` in a separate terminal. Optional camera questions require a separate download with `ollama pull gemma3:4b`. Skip both downloads for basic commands.
3. Inside nsp, double-click run.bat on Windows or run `bash run.sh` on Linux/macOS. The first start installs packages and downloads the English Whisper and Piper models. Keep the terminal open. Visit http://localhost:5055 if the page does not open automatically.
4. In Settings leave Voice engine on Local only. Wait for Whisper and Piper to appear ready. Start a call and allow microphone access. Try “What time is it?” and “Set a timer for five minutes.”

## Offline check

Disconnect the internet, close NSP and restart with the same launcher. Keep the venv and models folders. Normal restarts skip installation. Keep Ollama running for chat. Try “Open calculator”, “Find PDF files in Downloads” or “Explain a binary tree”. The last example needs the local chat model. Apps available vary by system. Keep the server running for reminders.

## Online use

Connect to the internet and enable Settings → Web access. Try “Search the web for Kampala news”. Web access is off initially and your choice is saved. Turn it off again to prevent NSP searches, page reads and website launches. Opening links also needs the apps permission. Search services receive queries and may limit requests. Local AI can generate queries from conversation context. External apps can independently access the internet. The separate browser voice option may transmit audio or text to a browser service. It resets to local on reload.

## 3D face

The bundled non-commercial Brunette avatar works offline. Choose a head under Settings → Look. You can add compatible models that you have permission to use to `models/avatar/`. FaceCap is not redistributed in this repository.

## Troubleshooting

- Missing voice or failed download? Reconnect and run `run.bat --setup` on Windows or `bash run.sh --setup` on Linux/macOS. Type commands while local speech is unavailable.
- If basic commands work but general chat does not, run `ollama list` and check that `llama3.2:1b` is installed and matches the Ollama model in `config.json`. AI-selected tools are off by default for this model; built-in app, file and timer commands still work.
- If the browser does not pick up a static file update, hard-refresh it with Ctrl+Shift+R. With no working voice, the latest reply remains on screen; full replies are under Settings → Conversation.
- If port 5055 is busy, stop the old NSP process before starting a new one.
- History, preferences, saved facts and reminders are local in data/. Keep this folder private.
- Run `venv/bin/python -m unittest -v` on Linux/macOS or `venv\Scripts\python.exe -m unittest -v` on Windows to check command routing and web controls.

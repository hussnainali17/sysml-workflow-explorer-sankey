# SysML Workflow Explorer

A web application that lets you upload a **SysML v2 `.sysml` file** and instantly explore its model as structured data, an interactive draggable workflow diagram, and a Sankey view of its object flows.

---

## ✨ Features

- **Upload any `.sysml` file** — parsed on the backend, never modified
- **Data view** — browse actions, hierarchy, inputs/outputs, control flows, object flows, relationships, unresolved references and diagnostics
- **Diagram view** — interactive, draggable, zoomable React Flow diagram with save/restore layout
- **Sankey view** — proportional data-flow ribbons between actions, draggable bars, save/restore layout
- **Source links** — every item links back to its line in the original file

---

## 🛠 Tech Stack

| Layer | Technology |
|---|---|
| Backend | Python · FastAPI · tree-sitter SysML v2 grammar |
| Frontend | React · Vite · Tailwind CSS · React Flow · d3-sankey |
| Tests | pytest (backend) · Vitest (frontend) · Playwright E2E |

---

## 📋 Prerequisites

| Tool | Minimum version |
|---|---|
| Python | 3.10+ |
| Node.js | 18+ |
| npm | 9+ |

---

## 🚀 Quick Start (Development)

### 1 — Clone the repository

```bash
git clone <your-repo-url>
cd sysml-workflow-explorer
```

### 2 — Set up the Backend

```bash
cd backend

# Create and activate a virtual environment
python -m venv venv

# Windows
venv\Scripts\activate

# macOS / Linux
source venv/bin/activate

# Install dependencies
pip install -r requirements-dev.txt

# Start the backend server (http://localhost:8000)
uvicorn app.main:app --reload --port 8000
```

> Interactive API docs are available at **http://localhost:8000/docs**

### 3 — Set up the Frontend

Open a **new terminal** in the project root:

```bash
cd frontend

# Install dependencies
npm install

# Start the dev server (http://localhost:5173)
npm run dev
```

### 4 — Open the app

Go to **http://localhost:5173** in your browser, then drop or choose any `.sysml` file to get started.

---

## ⚙️ Environment Variables

Copy `.env.example` to `.env` in the project root and adjust as needed:

```bash
cp .env.example .env
```

| Variable | Default | Description |
|---|---|---|
| `SYSML_PARSER` | `auto` | Parser to use: `auto` · `tree-sitter` · `syside` |
| `SYSML_DATA_DIR` | `./data` | Where uploaded models and layouts are stored |
| `SYSML_MAX_UPLOAD_BYTES` | `5242880` | Max upload size (5 MB) |
| `SYSML_CORS_ORIGINS` | `localhost:5173` | Comma-separated allowed origins |
| `SYSML_STATIC_DIR` | *(empty)* | Path to built frontend (production only) |
| `VITE_API_BASE` | *(empty)* | Frontend API base URL (leave empty for dev proxy) |

---

## 🏗 Production Build

Build the frontend and serve everything from a single FastAPI process:

```bash
# 1. Build the frontend
cd frontend
npm ci
npm run build

# 2. Run the backend serving the built frontend
cd ../backend
pip install -r requirements.txt

SYSML_STATIC_DIR=../frontend/dist \
SYSML_DATA_DIR=/var/lib/sysml \
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Put it behind a TLS reverse proxy (nginx or Caddy) and mount `SYSML_DATA_DIR` on persistent storage.

### Docker

```bash
docker compose up --build
```

A `Dockerfile` and `docker-compose.yml` are included in the project root.

---

## 🧪 Running Tests

### Backend tests

```bash
cd backend
pytest
```

### Frontend unit tests

```bash
cd frontend
npm test
```

### End-to-end tests (Playwright)

```bash
# 1. Build the frontend
cd frontend && npm run build

# 2. Start the backend in production mode
cd ../backend
SYSML_DATA_DIR=/tmp/e2e SYSML_STATIC_DIR=../frontend/dist \
uvicorn app.main:app --port 8000 &

# 3. Run E2E suites
node e2e/e2e.cjs http://localhost:8000
node e2e/second_model.cjs http://localhost:8000
```

---

## 📁 Project Structure

```
sysml-workflow-explorer/
├── backend/              # FastAPI backend
│   ├── app/
│   │   ├── parsers/      # SysML parser adapters
│   │   ├── main.py       # FastAPI app + routes
│   │   └── storage.py    # Model & layout persistence
│   ├── samples/          # Sample .sysml files
│   ├── tests/            # pytest test suite
│   └── requirements.txt
├── frontend/             # React + Vite frontend
│   ├── src/
│   │   ├── components/   # Reusable UI components
│   │   ├── views/        # Page-level views (Landing, DataView, Diagram, Sankey)
│   │   └── lib/          # Model helpers, API client, layout logic
│   └── package.json
├── e2e/                  # End-to-end Playwright tests
├── docs/                 # Additional documentation
├── docker-compose.yml
├── Dockerfile
└── .env.example
```

---

## 📄 License

This project is provided to the client for private use. All rights reserved.

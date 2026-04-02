## Screening Assistance – Backend (Python + FastAPI)

This project is an MVP backend for an AI-powered resume screening and candidate ranking system.

It exposes basic endpoints to:
- Create roles with job descriptions
- Bulk-upload candidates (CSV + resume files, stub implementation)
- List candidates with placeholder scores for a given role

### Tech stack

- **Backend**: Python, FastAPI
- **Server**: Uvicorn (ASGI)

### Setup

1. **Create and activate a virtual environment (recommended)**

```bash
cd "Screening Assistance"
python3 -m venv .venv
source .venv/bin/activate  # On Windows use: .venv\Scripts\activate
```

2. **Install dependencies**

```bash
pip install -r requirements.txt
```

3. **Run the API server**

```bash
uvicorn backend.main:app --reload --port 8000
```

4. **Open the interactive API docs**

- Visit: `http://localhost:8000/docs`

You should see:
- `GET /health` – basic health check
- `POST /roles` – create a role
- `GET /roles` – list roles
- `POST /candidates/bulk` – upload candidates and resumes (stub)
- `GET /roles/{role_id}/candidates` – list candidates with dummy scores for a role

### Frontend (local)

```bash
cd frontend
npm install
npm run dev
```

By default the frontend calls `http://localhost:8000`.  
To point to a deployed backend, set `VITE_API_BASE_URL` in `frontend/.env`.

### Deploy on Render

This repo includes a Render Blueprint file: `render.yaml`.

1. Push this project to GitHub.
2. In Render, create a new **Blueprint** service from that GitHub repo.
3. Render will create:
   - `screening-assistance-api` (Python web service)
   - `screening-assistance-frontend` (static web app)
4. In Render dashboard, set environment variables:
   - Backend: `OPENAI_API_KEY` (optional), `OPENAI_MODEL` (optional)
   - Frontend: `VITE_API_BASE_URL` = your backend Render URL
5. Redeploy frontend after setting `VITE_API_BASE_URL`.

**Manual Static Site (monorepo):** If the build log shows `Installing dependencies from requirements.txt` and Python, Render is using the **repo root** as the build context. Set **Root Directory** to `frontend`, then use **Build Command** `npm ci && npm run build` and **Publish Directory** `dist` (path is relative to `frontend`). That way Render does not see the root `requirements.txt` during the static build.

### E2E Smoke Test (local)

1. Start backend:

```bash
uvicorn backend.main:app --reload --port 8000
```

2. Start frontend in another terminal:

```bash
cd frontend
npm run dev
```

3. Validate:
   - Open frontend and create a role
   - Upload candidate resume
   - Run AI evaluation
   - Download evaluated CSV

# Screening-tool

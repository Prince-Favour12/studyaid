# StudyAid

StudyAid turns readable course PDFs into structured study tools. It supports normal course notes and course outlines, then saves generated kits for later review.

The app keeps the stack simple for a class project while using real AI logic:

- Frontend: plain HTML, CSS, and JavaScript
- Backend: Node.js, Express, and Multer
- AI service: FastAPI, `pdfplumber`, `PyMuPDF`, `pypdf`, and the OpenAI API
- Storage: local JSON database at `db/study-kits.json`

## Setup

Install Node dependencies:

```bash
npm install
```

Install Python dependencies:

```bash
pip install -r requirements.txt
```

On Windows, this may be more reliable:

```bash
py -m pip install -r requirements.txt
```

Create or update the local environment file:

```bash
cp .env.example .env
```

Then put your real OpenAI key in `.env`:

```text
OPENAI_API_KEY=your_real_openai_api_key
OPENAI_MODEL=gpt-4o
PORT=3000
AI_HOST=127.0.0.1
AI_PORT=8001
AI_SERVICE_URL=http://127.0.0.1:8001/analyze
```

Start the FastAPI AI service in one terminal:

```bash
python -m ai_service
```

Start the Express app in another terminal:

```bash
npm start
```

Open `http://localhost:3000`.

## How It Works

1. A student uploads a PDF from the Analyze PDF page.
2. Express stores the upload with Multer.
3. `server.js` sends the uploaded file path to the FastAPI service.
4. FastAPI extracts PDF text with `pdfplumber`, then falls back to `PyMuPDF`/`fitz` and `pypdf` if needed.
5. FastAPI sends a structured prompt to OpenAI and returns JSON.
6. Express saves the kit to `db/study-kits.json`.
7. Analyze PDF shows launch buttons for Flashcards, Quiz Builder, and Study Plan instead of dumping all generated content on one page.
8. Course outlines become week-by-week review cards with summaries, questions, and resources.

## Project Structure

```text
study-aid/
  ai_service.py          # FastAPI PDF extraction and OpenAI study-kit generation
  .env.example           # Environment variable template
  requirements.txt       # Python dependencies
  db/study-kits.json     # Local JSON database for generated kits
  server.js              # Express routes and FastAPI service client
  package.json           # Node dependencies and scripts
  public/
    css/style.css        # Product styling
    js/main.js           # Client-side rendering and form behavior
  views/
    index.html           # Landing page
    login.html           # Lightweight workspace entry
    dashboard.html       # Recent study kits and metrics
    upload.html          # PDF analyzer and generated results
  uploads/               # Uploaded PDFs, created automatically
```

## API Routes

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/` | Landing page |
| GET | `/login` | Workspace entry |
| GET | `/dashboard` | Study workspace |
| GET | `/upload` | PDF analyzer |
| GET | `/kit/:id` | Saved-kit chooser with Flashcards, Quiz Builder, and Study Plan options |
| GET | `/flashcards/:id` | Animated flashcard or weekly outline presentation |
| GET | `/api/stats` | Dashboard metrics and recent materials |
| GET | `/api/materials` | Saved kit list for sidebars |
| GET | `/api/materials/:id` | Full generated study kit for one material |
| GET | `/quiz/:id` | Quiz Builder page |
| GET | `/study-plan/:id` | Calendar-style Study Plan page |
| POST | `/api/upload` | Uploads a PDF and returns an AI-generated study kit |

## Notes

- PDFs must contain selectable text. Scanned image PDFs need OCR before upload.
- If one PDF library struggles with a file, the app automatically tries the next extractor.
- Uploaded files and generated records are local to the running project.
- The login page is intentionally lightweight so the presentation can focus on the PDF-to-study-kit workflow.

import json
import os
import re
from typing import Any, Callable, Dict, List

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel


load_dotenv()

MAX_CHARS = 24000

app = FastAPI(
    title="StudyAid AI Service",
    description="Extracts PDF text and generates structured study kits.",
    version="1.0.0",
)


class AnalyzeRequest(BaseModel):
    filePath: str
    courseTitle: str
    courseCode: str
    description: str = ""
    documentType: str = "courseNote"


def normalize_page_text(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def extract_with_pdfplumber(file_path: str) -> str:
    import pdfplumber

    pages: List[str] = []
    with pdfplumber.open(file_path) as pdf:
        for index, page in enumerate(pdf.pages):
            text = normalize_page_text(page.extract_text() or "")
            if text:
                pages.append(f"[Page {index + 1}] {text}")

    return "\n\n".join(pages).strip()


def extract_with_fitz(file_path: str) -> str:
    import fitz

    pages: List[str] = []
    with fitz.open(file_path) as document:
        for index, page in enumerate(document):
            text = normalize_page_text(page.get_text("text"))
            if text:
                pages.append(f"[Page {index + 1}] {text}")

    return "\n\n".join(pages).strip()


def extract_with_pypdf(file_path: str) -> str:
    from pypdf import PdfReader

    reader = PdfReader(file_path)
    pages: List[str] = []

    for index, page in enumerate(reader.pages):
        text = normalize_page_text(page.extract_text() or "")
        if text:
            pages.append(f"[Page {index + 1}] {text}")

    return "\n\n".join(pages).strip()


def extract_pdf_text(file_path: str) -> Dict[str, str]:
    if not os.path.exists(file_path):
        raise RuntimeError(f"Uploaded PDF was not found at {file_path}.")

    extractors: List[tuple[str, Callable[[str], str]]] = [
        ("pdfplumber", extract_with_pdfplumber),
        ("PyMuPDF / fitz", extract_with_fitz),
        ("pypdf", extract_with_pypdf),
    ]
    errors: List[str] = []

    for name, extractor in extractors:
        try:
            text = extractor(file_path)
            if text:
                return {"text": text, "extractor": name}
            errors.append(f"{name}: no readable text found")
        except ImportError as exc:
            errors.append(f"{name}: missing package ({exc.name})")
        except Exception as exc:
            errors.append(f"{name}: {exc}")

    raise RuntimeError(
        "No readable text was found in this PDF. Tried "
        + "; ".join(errors)
        + ". If this is a scanned PDF, run OCR first."
    )


def build_note_prompt(course_title: str, course_code: str, description: str, source_text: str) -> str:
    trimmed_text = source_text[:MAX_CHARS]
    return f"""
You are StudyAid, an academic study assistant for university students.

Analyze the course material and return only valid JSON. Do not include markdown.

Course:
- Title: {course_title}
- Code: {course_code}
- Student context: {description or "Not provided"}

Material text:
{trimmed_text}

Create a practical study kit from the material. Keep it grounded in the PDF. Use this exact JSON shape:
{{
  "summary": "5-7 sentence plain-English overview of the material",
  "keyIdeas": ["6 concise high-value concepts"],
  "flashcards": [
    {{"question": "Question", "answer": "Answer"}}
  ],
  "quizQuestions": [
    {{"question": "Exam-style question", "answer": "Expected answer", "difficulty": "Easy|Medium|Hard"}}
  ],
  "lecturerQuestions": ["5 thoughtful questions the student can ask in class"],
  "resources": [
    {{"type": "Search", "title": "Resource/search title", "link": "https://www.google.com/search?q=query"}}
  ],
  "studyPlan": [
    {{"step": "Study action", "time": "Estimated time", "why": "Why it helps"}}
  ],
  "confidence": "Short note about how much text was available and any limitations"
}}

Requirements:
- Generate 8 flashcards.
- Generate 6 quiz questions across difficulty levels.
- Generate 4 resource links as search URLs for the exact topics, not generic homepages.
- Avoid phrases like "according to the material" unless needed.
- If the material is thin, be honest in confidence and still produce useful output.
"""


def build_outline_prompt(course_title: str, course_code: str, description: str, source_text: str) -> str:
    trimmed_text = source_text[:MAX_CHARS]
    return f"""
You are StudyAid, an academic course-planning assistant for university students.

The uploaded PDF is a course outline or course compact. Analyze the weekly schedule and return only valid JSON. Do not include markdown.

Course:
- Title: {course_title}
- Code: {course_code}
- Student context: {description or "Not provided"}

Course outline text:
{trimmed_text}

Create a week-by-week study kit from the outline. Use this exact JSON shape:
{{
  "documentType": "courseOutline",
  "summary": "5-7 sentence overview of how the course is structured and what the student should expect",
  "keyIdeas": ["6 major course themes"],
  "outlineWeeks": [
    {{
      "week": "Week 1",
      "title": "Topic title from the outline",
      "type": "teaching|test|exam|revision",
      "summary": "Detailed useful summary for teaching/revision weeks. Empty string for test or exam weeks.",
      "questions": [
        {{"question": "Revision or exam-style question", "answer": "Expected answer", "difficulty": "Easy|Medium|Hard"}}
      ],
      "resources": [
        {{"type": "Search", "title": "Resource/search title", "link": "https://www.google.com/search?q=query"}}
      ]
    }}
  ],
  "quizQuestions": [
    {{"question": "Cumulative exam-style question from teaching weeks", "answer": "Expected answer", "difficulty": "Easy|Medium|Hard", "week": "Week number or Revision"}}
  ],
  "studyPlan": [
    {{"day": "Day 1", "focus": "Study action", "duration": "Estimated time", "source": "Week/topic this comes from"}}
  ],
  "confidence": "Short note about how clear the weekly outline was"
}}

Requirements:
- Preserve every week you can detect from the course outline.
- For weeks labeled test, examination, exam, midterm, assessment, or no lecture, set type to "test" or "exam", keep summary as an empty string, and create revision questions from previous teaching weeks.
- For teaching weeks, write a detailed summary, 3 useful questions, and 2 targeted resource searches.
- Generate at least 10 cumulative quiz questions across the course from teaching weeks.
- Build a simple study calendar that follows the course order.
- Keep everything grounded in the outline. Do not invent weeks that are not implied by the PDF.
"""


def build_prompt(
    course_title: str,
    course_code: str,
    description: str,
    source_text: str,
    document_type: str,
) -> str:
    if document_type == "courseOutline":
        return build_outline_prompt(course_title, course_code, description, source_text)

    return build_note_prompt(course_title, course_code, description, source_text)


def clean_json_response(content: str) -> Dict[str, Any]:
    content = content.strip()
    if content.startswith("```"):
        content = re.sub(r"^```(?:json)?", "", content).strip()
        content = re.sub(r"```$", "", content).strip()

    return json.loads(content)


def generate_with_openai(prompt: str) -> Dict[str, Any]:
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is not set in your .env file.")

    try:
        from openai import OpenAI
    except ImportError as exc:
        raise RuntimeError(
            "Missing Python dependency: openai. Run `pip install -r requirements.txt`."
        ) from exc

    client = OpenAI(api_key=api_key)
    model = os.environ.get("OPENAI_MODEL", "gpt-4o")

    response = client.chat.completions.create(
        model=model,
        messages=[
            {
                "role": "system",
                "content": "Return only valid JSON. Be accurate, concise, and useful for studying.",
            },
            {"role": "user", "content": prompt},
        ],
        temperature=0.35,
    )

    content = response.choices[0].message.content or ""
    return clean_json_response(content)


def analyze_pdf(payload: AnalyzeRequest) -> Dict[str, Any]:
    extraction = extract_pdf_text(payload.filePath)
    text = extraction["text"]
    prompt = build_prompt(
        payload.courseTitle,
        payload.courseCode,
        payload.description,
        text,
        payload.documentType,
    )
    result = generate_with_openai(prompt)
    result["documentType"] = payload.documentType
    result["sourceStats"] = {
        "charactersExtracted": len(text),
        "charactersAnalyzed": min(len(text), MAX_CHARS),
        "extractor": extraction["extractor"],
    }
    return result


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.post("/analyze")
def analyze(payload: AnalyzeRequest) -> Dict[str, Any]:
    try:
        return analyze_pdf(payload)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def main() -> None:
    import uvicorn

    host = os.environ.get("AI_HOST", "127.0.0.1")
    port = int(os.environ.get("AI_PORT", "8001"))
    uvicorn.run("ai_service:app", host=host, port=port, reload=False)


if __name__ == "__main__":
    main()

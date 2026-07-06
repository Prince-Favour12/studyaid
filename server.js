require("dotenv").config();

const express = require("express");
const fs = require("fs");
const http = require("http");
const https = require("https");
const multer = require("multer");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || "http://127.0.0.1:8001/analyze";
const uploadsDir = path.join(__dirname, "uploads");
const dbDir = path.join(__dirname, "db");
const dbPath = path.join(dbDir, "study-kits.json");

fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(dbDir, { recursive: true });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

const upload = multer({
  dest: uploadsDir,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const isPdf =
      file.mimetype === "application/pdf" ||
      path.extname(file.originalname).toLowerCase() === ".pdf";

    if (!isPdf) {
      return cb(new Error("Upload a PDF file so StudyAid can extract the text."));
    }

    cb(null, true);
  },
});

function loadMaterials() {
  try {
    if (!fs.existsSync(dbPath)) return [];
    return JSON.parse(fs.readFileSync(dbPath, "utf8"));
  } catch (error) {
    console.warn("Could not load study kit database:", error.message);
    return [];
  }
}

function saveMaterials() {
  fs.writeFileSync(dbPath, JSON.stringify(materials, null, 2));
}

function publicMaterial(material) {
  const { studyAid, ...rest } = material;
  return rest;
}

function getOutlineWeeks(studyAid) {
  return studyAid?.outlineWeeks || studyAid?.weeks || [];
}

function countFlashcards(studyAid, documentType) {
  if (documentType === "courseOutline") {
    return getOutlineWeeks(studyAid).filter((week) => {
      const type = String(week.type || "").toLowerCase();
      return type !== "exam" && type !== "test";
    }).length;
  }

  return studyAid.flashcards?.length || 0;
}

function countQuestions(studyAid, documentType) {
  if (documentType === "courseOutline") {
    return getOutlineWeeks(studyAid).reduce(
      (sum, week) => sum + (week.questions?.length || 0),
      0
    );
  }

  return studyAid.quizQuestions?.length || 0;
}

function countResources(studyAid, documentType) {
  if (documentType === "courseOutline") {
    return getOutlineWeeks(studyAid).reduce(
      (sum, week) => sum + (week.resources?.length || 0),
      0
    );
  }

  return studyAid.resources?.length || 0;
}

let materials = loadMaterials();

function postJson(url, payload) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const body = JSON.stringify(payload);
    const transport = parsedUrl.protocol === "https:" ? https : http;

    const request = transport.request(
      parsedUrl,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        timeout: 120000,
      },
      (response) => {
        let responseBody = "";

        response.on("data", (chunk) => {
          responseBody += chunk.toString();
        });

        response.on("end", () => {
          let parsedBody = {};
          try {
            parsedBody = responseBody ? JSON.parse(responseBody) : {};
          } catch (error) {
            return reject(new Error(`AI service returned invalid JSON: ${responseBody}`));
          }

          if (response.statusCode < 200 || response.statusCode >= 300) {
            return reject(
              new Error(parsedBody.detail || parsedBody.error || "AI service request failed.")
            );
          }

          resolve(parsedBody);
        });
      }
    );

    request.on("timeout", () => {
      request.destroy(new Error("AI service timed out while analyzing the PDF."));
    });

    request.on("error", (error) => {
      reject(
        new Error(
          `Could not reach the AI service at ${url}. Start it with \`python -m ai_service\`. ${error.message}`
        )
      );
    });

    request.write(body);
    request.end();
  });
}

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "index.html"));
});

app.get("/login", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "login.html"));
});

app.get("/dashboard", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "dashboard.html"));
});

app.get("/upload", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "upload.html"));
});

app.get("/flashcards/:id", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "flashcards.html"));
});

app.get("/kit", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "kit.html"));
});

app.get("/kit/:id", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "kit.html"));
});

app.get("/quiz/:id", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "quiz.html"));
});

app.get("/study-plan/:id", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "study-plan.html"));
});

app.get("/api/stats", (req, res) => {
  const totals = materials.reduce(
    (acc, material) => {
      acc.flashcards += material.flashcardsCount || 0;
      acc.questions += material.questionsCount || 0;
      acc.resources += material.resourcesCount || 0;
      return acc;
    },
    { flashcards: 0, questions: 0, resources: 0 }
  );

  res.json({
    materialsUploaded: materials.length,
    flashcardsGenerated: totals.flashcards,
    quizQuestions: totals.questions,
    resourcesFound: totals.resources,
    recentMaterials: materials
      .slice(-5)
      .reverse()
      .map(publicMaterial),
  });
});

app.get("/api/materials", (req, res) => {
  res.json(materials.slice().reverse().map(publicMaterial));
});

app.get("/api/materials/:id", (req, res) => {
  const material = materials.find((item) => item.id === Number(req.params.id));

  if (!material) {
    return res.status(404).json({ error: "Study kit not found." });
  }

  res.json(material);
});

app.post("/api/upload", upload.single("file"), async (req, res) => {
  const { courseTitle, courseCode, description, documentType } = req.body;

  if (!courseTitle || !courseCode) {
    return res.status(400).json({
      error: "Course title and course code are required.",
    });
  }

  if (!req.file) {
    return res.status(400).json({
      error: "Please upload a PDF course material.",
    });
  }

  try {
    const studyAid = await postJson(AI_SERVICE_URL, {
      filePath: req.file.path,
      courseTitle,
      courseCode,
      description,
      documentType: documentType || "courseNote",
    });

    const resolvedDocumentType = documentType || studyAid.documentType || "courseNote";
    const newMaterial = {
      id: Date.now(),
      courseTitle,
      courseCode,
      documentType: resolvedDocumentType,
      description: description || "",
      fileName: req.file.originalname,
      flashcardsCount: countFlashcards(studyAid, resolvedDocumentType),
      questionsCount: countQuestions(studyAid, resolvedDocumentType),
      resourcesCount: countResources(studyAid, resolvedDocumentType),
      uploadedAt: new Date().toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
      summary: studyAid.summary || "",
      confidence: studyAid.confidence || "Ready",
      studyAid,
    };

    materials.push(newMaterial);
    saveMaterials();

    res.json({
      message: "Study kit generated.",
      material: newMaterial,
      studyAid,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ error: error.message });
  }

  if (error) {
    return res.status(400).json({ error: error.message });
  }

  next();
});

app.listen(PORT, () => {
  console.log(`StudyAid running at http://localhost:${PORT}`);
});

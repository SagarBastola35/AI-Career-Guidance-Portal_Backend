import { analyzeResumeWithAI } from "../services/aiService.js";
import Resume from "../models/Resume.js";
import fs from "fs";
import PDF from "pdf-parse/lib/pdf-parse.js";
import crypto from "crypto";

/* ============================================================
   Ensure uploads/ folder exists (Render's filesystem is ephemeral)
   ============================================================ */
if (!fs.existsSync("uploads")) {
  fs.mkdirSync("uploads", { recursive: true });
  console.log("[Startup] Created uploads/ directory");
}

/* ============================================================
   In-memory job store
   ============================================================ */
const jobs = new Map();

// Clean up finished/failed jobs older than 30 min
setInterval(
  () => {
    const now = Date.now();
    for (const [id, job] of jobs) {
      if (now - job.createdAt > 30 * 60 * 1000) jobs.delete(id);
    }
  },
  5 * 60 * 1000
);

/* ============================================================
   Extract text from PDF
   ============================================================ */
async function extractPdfText(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    const pdfData = await PDF(buf);
    return pdfData.text || "";
  } catch (err) {
    console.error("PDF parsing error:", err.message);
    return "[Could not extract text from PDF]";
  }
}

/* ============================================================
   Background job processor
   Runs AFTER the HTTP response has already been sent.
   ============================================================ */
async function processResumeJob(jobId, filePath, fileName, mimetype, userId) {
  const startedAt = Date.now();
  try {
    // 1. Extract text
    const lower = fileName.toLowerCase();
    const isPdf =
      mimetype === "application/pdf" ||
      (mimetype === "application/octet-stream" && lower.endsWith(".pdf")) ||
      lower.endsWith(".pdf");

    let extractedText = "";
    if (isPdf) {
      extractedText = await extractPdfText(filePath);
    } else if (mimetype === "text/plain" || lower.endsWith(".txt")) {
      extractedText = fs.readFileSync(filePath, "utf8");
    } else {
      throw new Error("Only PDF or TXT files are supported");
    }

    // 2. AI analysis (slow — 30-60s)
    const analysis = await analyzeResumeWithAI(extractedText);

    // 3. Save to DB
    const resume = await Resume.create({
      user: userId,
      fileName,
      fileUrl: filePath,
      extractedText: extractedText.substring(0, 1000),
      analysis: {
        strengths: analysis.strengths || [],
        weaknesses: analysis.weaknesses || [],
        atsScore: analysis.atsScore || 0,
        suggestions: analysis.suggestions || [],
        keywords: analysis.keywords || [],
        overallRating: analysis.overallRating || 0,
      },
    });

    // 4. Update job store
    const existing = jobs.get(jobId);
    jobs.set(jobId, {
      status: "completed",
      result: {
        id: resume._id,
        fileName: resume.fileName,
        uploadedAt: resume.uploadedAt,
        analysis: resume.analysis,
      },
      createdAt: existing?.createdAt || Date.now(),
    });

    console.log(
      `[Job ${jobId}] completed in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
    );
  } catch (err) {
    console.error(`[Job ${jobId}] failed:`, err.message);
    const existing = jobs.get(jobId);
    jobs.set(jobId, {
      status: "error",
      error: err.message,
      createdAt: existing?.createdAt || Date.now(),
    });
  } finally {
    // Always clean up the uploaded file
    try {
      if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      /* ignore */
    }
  }
}

/* ============================================================
   POST /api/resume/upload
   Returns jobId in <3s — mobile-safe.
   ============================================================ */
export const uploadResume = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "No file uploaded" });
    }

    // ✅ Capture everything BEFORE the response finishes
    const jobId = crypto.randomUUID();
    const filePath = req.file.path;
    const originalName = req.file.originalname;
    const mimetype = req.file.mimetype;
    const userId = req.user._id;

    jobs.set(jobId, { status: "processing", createdAt: Date.now() });

    console.log(
      `[Job ${jobId}] started for ${originalName} (${req.file.size} bytes)`
    );

    // 🔑 Respond immediately — this is the mobile fix
    res.status(202).json({
      jobId,
      status: "processing",
      message: "Resume received, processing started",
    });

    // 🔥 Fire-and-forget with captured values (no req reference)
    setImmediate(() => {
      processResumeJob(jobId, filePath, originalName, mimetype, userId);
    });
  } catch (err) {
    console.error("Upload error:", err);
    res
      .status(500)
      .json({ message: "Failed to start processing", error: err.message });
  }
};

/* ============================================================
   GET /api/resume/status/:jobId
   Fast polling endpoint.
   ============================================================ */
export const getJobStatus = (req, res) => {
  const { jobId } = req.params;
  const job = jobs.get(jobId);

  if (!job) {
    return res.status(404).json({ status: "not_found" });
  }

  if (job.status === "completed") {
    return res.json({ status: "completed", resume: job.result });
  }

  if (job.status === "error") {
    return res.json({ status: "error", error: job.error });
  }

  return res.json({ status: "processing" });
};

/* ============================================================
   Existing list/get/delete endpoints (unchanged)
   ============================================================ */
export const getUserResumes = async (req, res) => {
  try {
    const resumes = await Resume.find({ user: req.user._id }).sort({
      uploadedAt: -1,
    });
    res.json(resumes);
  } catch (error) {
    console.error("Get resumes error:", error);
    res
      .status(500)
      .json({ message: "Failed to fetch resumes", error: error.message });
  }
};

export const getResumeById = async (req, res) => {
  try {
    const resume = await Resume.findOne({
      _id: req.params.id,
      user: req.user._id,
    });
    if (!resume) return res.status(404).json({ message: "Resume not found" });
    res.json(resume);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to fetch resume", error: error.message });
  }
};

export const deleteResume = async (req, res) => {
  try {
    const resume = await Resume.findOneAndDelete({
      _id: req.params.id,
      user: req.user._id,
    });
    if (!resume) return res.status(404).json({ message: "Resume not found" });
    res.json({ message: "Resume deleted successfully" });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to delete resume", error: error.message });
  }
};

import express from "express";
import multer from "multer";
import fs from "fs";
import { protect } from "../middleware/auth.js";
import {
  uploadResume,
  getJobStatus,
  getUserResumes,
  getResumeById,
  deleteResume,
} from "../controllers/resumeController.js";

// Ensure uploads folder exists before Multer tries to write to it
if (!fs.existsSync("uploads")) fs.mkdirSync("uploads", { recursive: true });

const router = express.Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, "uploads/"),
    filename: (req, file, cb) =>
      cb(null, `${Date.now()}-${file.originalname.replace(/\s+/g, "_")}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const name = (file.originalname || "").toLowerCase();
    const isPdf =
      file.mimetype === "application/pdf" ||
      (file.mimetype === "application/octet-stream" && name.endsWith(".pdf")) ||
      name.endsWith(".pdf");
    const isTxt = file.mimetype === "text/plain" || name.endsWith(".txt");
    if (isPdf || isTxt) return cb(null, true);
    cb(new Error("Only PDF or TXT files are allowed"));
  },
});

router.use(protect);

router.post("/upload", upload.single("resume"), uploadResume);
router.get("/status/:jobId", getJobStatus);
router.get("/", getUserResumes);
router.get("/:id", getResumeById);
router.delete("/:id", deleteResume);

export default router;

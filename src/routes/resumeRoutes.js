import express from "express";
import multer from "multer";
import { protect } from "../middleware/auth.js";
import {
  uploadResume,
  getJobStatus,
  getUserResumes,
  getResumeById,
  deleteResume,
} from "../controllers/resumeController.js";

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

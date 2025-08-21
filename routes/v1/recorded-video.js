/**
 * Routes for recorded video streaming
 */

const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { verifyJwt } = require("../../middlewares/auth");
const videoController = require("../../controllers/stream/video-upload.controller");

// Configure multer for video file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadDir = path.join(__dirname, "../../media/uploads");
        
        // Create directory if it doesn't exist
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        // Generate unique filename with timestamp and original extension
        const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
        const ext = path.extname(file.originalname);
        cb(null, "video-" + uniqueSuffix + ext);
    }
});

// File filter to only accept video files
const fileFilter = (req, file, cb) => {
    // Accept only video files
    if (file.mimetype.startsWith("video/")) {
        cb(null, true);
    } else {
        cb(new Error("Only video files are allowed"), false);
    }
};

// Configure upload middleware
const upload = multer({
    storage: storage,
    fileFilter: fileFilter,
    limits: {
        fileSize: 1024 * 1024 * 500 // 500 MB max file size
    }
});

// Create a new recorded stream
router.post("/", verifyJwt, videoController.createRecordedStream);

// Upload video file for a recorded stream
router.post(
    "/:streamId/upload",
    verifyJwt,
    upload.single("video"),
    videoController.uploadVideoFile
);

// Get recorded stream status
router.get("/:streamId/status", verifyJwt, videoController.getRecordedStreamStatus);

// Get all recorded streams
router.get("/", videoController.getAllRecordedStreams);

// Get transcoding job status
router.get("/transcoding/status", verifyJwt, videoController.getTranscodingStatus);

// Fix stream symlinks
router.post("/:streamId/fix-symlinks", verifyJwt, videoController.fixStreamSymlinks);

// Fix all stream symlinks
router.post("/fix-all-symlinks", verifyJwt, videoController.fixAllStreamSymlinks);

// Fix missing playlists for a specific stream
router.post("/:streamId/fix-playlists", verifyJwt, videoController.fixMissingPlaylists);

module.exports = router;
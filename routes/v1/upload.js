const express = require('express');
const router = express.Router();
const multer = require('multer');
const { uploadImage, uploadMultipleImages, uploadVideoToS3 } = require('../../controllers/upload/upload.controller');
const { verifyJwt } = require('../../middlewares/auth');

// Configure Multer for memory storage (needed for S3 streaming)
const storage = multer.memoryStorage();
const upload = multer({ 
    storage: storage,
    limits: {
        fileSize: 5 * 1024 * 1024, // Limit file size to 5MB
    }
});

// Configure Multer for video uploads
const videoStorage = multer.memoryStorage();
const videoUpload = multer({
    storage: videoStorage,
    limits: {
        fileSize: 250 * 1024 * 1024, // Limit file size to 250MB for videos
    }
});

/**
 * @route POST /v1/upload/image
 * @desc Upload a single image to S3
 * @access Public
 */
router.post('/image', upload.single('image'), uploadImage);

/**
 * @route POST /v1/upload/images
 * @desc Upload multiple images to S3
 * @access Public
 */
router.post('/images', upload.array('images', 10), uploadMultipleImages);

/**
 * @route POST /v1/upload/video
 * @desc Upload a video to S3 and get the URL
 * @access Private (requires authentication)
 */
router.post('/video', verifyJwt, videoUpload.single('video'), uploadVideoToS3);

module.exports = router; 
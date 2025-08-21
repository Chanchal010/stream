const express = require('express');
const router = express.Router();
const multer = require("multer");
const path = require("path");

// Configure multer for profile image uploads
const storage = multer.memoryStorage();
const imageFileFilter = (req, file, cb) => {
    // Accept images only
    if (!file.originalname.match(/\.(jpg|jpeg|png|gif)$/i)) {
        return cb(new Error("Only image files are allowed!"), false);
    }
    cb(null, true);
};

const upload = multer({
    storage: storage,
    fileFilter: imageFileFilter,
    limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
});

// Configure multer for multiple image uploads (gallery)
const galleryUpload = multer({
    storage: storage,
    fileFilter: imageFileFilter,
    limits: {
        fileSize: 5 * 1024 * 1024, // 5MB per file
        files: 3 // Maximum 3 files
    }
});

const { verifyJwt } = require('../../middlewares/auth');
const userController = require('../../controllers/auth/user/user.controller');
const categoryController = require('../../controllers/category/category.controller');
const communicationController = require('../../controllers/user/communication.controller');

router.post('/register', userController.registerUser);
router.post('/login', userController.loginUser);
router.put('/profile', verifyJwt, userController.updateUserProfile);

// Protected routes - require authentication
router.use(verifyJwt);

router.post('/logout', userController.logoutUser);
router.post('/is18Plus', userController.is18Plus);
router.get('/profile', userController.getProfile);
router.post('/isStreamCreator', userController.isStreamCreator);


// Profile picture upload route with error handling
router.post('/profileImageUpload', (req, res, next) => {
    upload.single('profileImage')(req, res, (err) => {
        if (err instanceof multer.MulterError) {
            // A Multer error occurred when uploading
            let errorMessage = 'File upload error';
            if (err.code === 'LIMIT_FILE_SIZE') {
                errorMessage = 'File size exceeds the limit (5MB)';
            }
            return res.status(400).json({
                status: 400,
                message: errorMessage
            });
        } else if (err) {
            // An unknown error occurred
            return res.status(400).json({
                status: 400,
                message: err.message
            });
        }
        // Everything went fine, proceed
        next();
    });
}, userController.profileImageUpload);

// Gallery image upload route with error handling
router.post('/galleryUpload', (req, res, next) => {
    galleryUpload.array('galleryImages', 3)(req, res, (err) => {
        if (err instanceof multer.MulterError) {
            // A Multer error occurred when uploading
            let errorMessage = 'File upload error';
            if (err.code === 'LIMIT_FILE_SIZE') {
                errorMessage = 'One or more files exceed the size limit (5MB per file)';
            } else if (err.code === 'LIMIT_FILE_COUNT') {
                errorMessage = 'Maximum 3 images allowed per upload';
            } else if (err.code === 'LIMIT_UNEXPECTED_FILE') {
                errorMessage = 'Unexpected field name. Use "galleryImages" as field name';
            }
            return res.status(400).json({
                status: 400,
                message: errorMessage
            });
        } else if (err) {
            // An unknown error occurred
            return res.status(400).json({
                status: 400,
                message: err.message
            });
        }
        // Everything went fine, proceed
        next();
    });
}, userController.uploadGalleryImages);

// Remove gallery image route
router.delete('/gallery/:imageId', userController.removeGalleryImage);

// Category GET routes - Added to user routes as requested
router.get('/categories', categoryController.getAllCategories);
router.get('/categories/:id', categoryController.getCategoryById);

// Communication services routes - Diamond deduction APIs
router.post('/video-call/charge/:userId', communicationController.deductDiamondsForVideoCall);
router.post('/audio-call/charge/:userId', communicationController.deductDiamondsForAudioCall);
router.post('/messaging/charge', communicationController.deductDiamondsForMessaging);
router.post('/live-stream/charge', communicationController.deductDiamondsForLiveStream);
router.get('/communication/charges', communicationController.getCommunicationCharges);

module.exports = router;



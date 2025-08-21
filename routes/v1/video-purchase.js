const express = require('express');
const router = express.Router();
const { verifyJwt } = require('../../middlewares/auth');
const videoPurchaseController = require('../../controllers/auth/user/video-purchase.controller');

// All routes require authentication
router.use(verifyJwt);

// Purchase a video
router.post('/purchase', videoPurchaseController.purchaseVideo);

// Get all purchased videos
router.get('/purchased', videoPurchaseController.getPurchasedVideos);

// Check if a video has been purchased
router.get('/status/:videoId', videoPurchaseController.checkPurchaseStatus);

// Check purchase status for all videos from a creator
router.get('/creator-status/:creatorId', videoPurchaseController.checkCreatorVideosPurchaseStatus);

module.exports = router; 
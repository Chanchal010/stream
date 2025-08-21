/**
 * Routes for recorded video streaming
 */

const express = require('express');
const router = express.Router();
const { verifyJwt } = require('../../middlewares/auth');
const videoController = require('../../controllers/auth/user/video.controller');

// All routes require authentication
router.use(verifyJwt);

// Creator status management
router.post('/stream-creator-status', videoController.updateCreatorStatus);

// Video creation route (accepts pre-uploaded video URL)
router.post('/upload', videoController.uploadUserVideo);

// Video listing and retrieval
router.get('/profile', videoController.getVideoProfile);
router.get('/favorites', videoController.getFavoriteVideos);
router.get('/creator/:creatorId', videoController.getCreatorProfile);
router.get('/user/:userId', videoController.getVideosByUserId);
router.get('/:videoId', videoController.getVideoById);

// Fan club management
router.post('/fanclub/join', videoController.joinFanClub);
router.post('/fanclub/leave', videoController.leaveFanClub);
router.get('/fanclub/status/:creatorId', videoController.checkFanClubStatus);

// Favorite videos
router.post('/favorite', videoController.toggleFavoriteVideo);

module.exports = router; 
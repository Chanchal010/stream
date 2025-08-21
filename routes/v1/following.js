const express = require('express');
const router = express.Router();
const {
    followUser,
    unfollowUser,
    getUserFollowers,
    getUserFollowing,
    checkFollowStatus,
    getFollowStats
} = require('../../controllers/auth/user/following.controller');
const { verifyJwt } = require('../../middlewares/auth');

// Follow/Unfollow routes
router.post('/follow', verifyJwt, followUser);
router.post('/unfollow', verifyJwt, unfollowUser);

// Get followers/following
router.get('/followers/:userId', verifyJwt, getUserFollowers);
router.get('/following/:userId', verifyJwt, getUserFollowing);

// Check follow status
router.get('/status/:userId', verifyJwt, checkFollowStatus);

// Get follow statistics
router.get('/stats/:userId', verifyJwt, getFollowStats);

module.exports = router;

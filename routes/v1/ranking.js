const express = require('express');
const router = express.Router();
const { verifyJwt } = require('../../middlewares/auth');
const rankingController = require('../../controllers/auth/user/ranking.controller');

/**
 * @route POST /v1/ranking/calculate
 * @desc Manually trigger daily ranking calculation
 * @access Private (Admin/System)
 */
router.post('/calculate', verifyJwt, rankingController.calculateDailyRankings);

/**
 * @route GET /v1/ranking/leaderboard
 * @desc Get current leaderboard
 * @access Public
 * @query date - Date in YYYY-MM-DD format (optional, defaults to today)
 * @query limit - Number of top creators to return (optional, defaults to 50)
 */
router.get('/leaderboard', rankingController.getLeaderboard);

/**
 * @route GET /v1/ranking/creator/:creatorId
 * @desc Get specific creator's ranking information
 * @access Public
 * @param creatorId - Creator's user ID
 * @query days - Number of days of history to return (optional, defaults to 30)
 */
router.get('/creator/:creatorId', rankingController.getCreatorRanking);

/**
 * @route GET /v1/ranking/my-ranking
 * @desc Get current user's ranking (for authenticated creators)
 * @access Private (Creators only)
 * @query days - Number of days of history to return (optional, defaults to 30)
 */
router.get('/my-ranking', verifyJwt, rankingController.getMyRanking);

/**
 * @route GET /v1/ranking/stats
 * @desc Get ranking statistics for a specific date
 * @access Public
 * @query date - Date in YYYY-MM-DD format (optional, defaults to today)
 */
router.get('/stats', rankingController.getRankingStats);

module.exports = router;
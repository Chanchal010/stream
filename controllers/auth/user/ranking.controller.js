const mongoose = require("mongoose");
const RankingService = require("../../../service/ranking-service");
const Rank = require("../../../Models/auth/user/rank.model");
const User = require("../../../Models/auth/user/user.model");

/**
 * Manually trigger daily ranking calculation
 * Admin/System endpoint to calculate rankings for a specific date
 */
const calculateDailyRankings = async (req, res) => {
    try {
        const { date } = req.body;
        let targetDate = new Date();
        
        if (date) {
            targetDate = new Date(date);
            if (isNaN(targetDate.getTime())) {
                return res.status(400).json({
                    status: 400,
                    message: "Invalid date format. Use YYYY-MM-DD"
                });
            }
        }

        console.log(`Manual ranking calculation triggered for ${targetDate.toISOString().split('T')[0]}`);
        
        const result = await RankingService.calculateDailyRankings(targetDate);

        return res.status(200).json({
            status: 200,
            message: "Daily rankings calculated successfully",
            data: result
        });

    } catch (error) {
        console.error("Error in manual ranking calculation:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to calculate rankings",
            error: error.message
        });
    }
};

/**
 * Get current leaderboard
 */
const getLeaderboard = async (req, res) => {
    try {
        const { date, limit = 50 } = req.query;
        let targetDate = new Date();
        
        if (date) {
            targetDate = new Date(date);
            if (isNaN(targetDate.getTime())) {
                return res.status(400).json({
                    status: 400,
                    message: "Invalid date format. Use YYYY-MM-DD"
                });
            }
        }

        const leaderboard = await RankingService.getLeaderboard(targetDate, parseInt(limit));

        return res.status(200).json({
            status: 200,
            message: "Leaderboard retrieved successfully",
            data: {
                date: targetDate.toISOString().split('T')[0],
                totalCreators: leaderboard.length,
                leaderboard: leaderboard
            }
        });

    } catch (error) {
        console.error("Error getting leaderboard:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get leaderboard",
            error: error.message
        });
    }
};

/**
 * Get creator's ranking information
 */
const getCreatorRanking = async (req, res) => {
    try {
        const { creatorId } = req.params;
        const { days = 30 } = req.query;

        // Validate creator ID
        if (!mongoose.Types.ObjectId.isValid(creatorId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid creator ID"
            });
        }

        // Get creator info
        const creator = await User.findById(creatorId, 'username profilePicture isStreamCreator creatorRanking');
        if (!creator) {
            return res.status(404).json({
                status: 404,
                message: "Creator not found"
            });
        }

        if (!creator.isStreamCreator) {
            return res.status(400).json({
                status: 400,
                message: "User is not a creator"
            });
        }

        // Get ranking history
        const rankingHistory = await RankingService.getCreatorRankingHistory(creatorId, parseInt(days));

        // Get current rank (today's or latest)
        const today = new Date();
        const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());
        
        let currentRank = await Rank.findOne({
            creatorId: new mongoose.Types.ObjectId(creatorId),
            rankDate: todayOnly
        }).populate('topVideo.videoId', 'title thumbnailUrl');

        // If no rank for today, get the latest one
        if (!currentRank) {
            currentRank = await Rank.findOne({
                creatorId: new mongoose.Types.ObjectId(creatorId)
            })
            .sort({ rankDate: -1 })
            .populate('topVideo.videoId', 'title thumbnailUrl');
        }

        return res.status(200).json({
            status: 200,
            message: "Creator ranking retrieved successfully",
            data: {
                creator: {
                    _id: creator._id,
                    username: creator.username,
                    profilePicture: creator.profilePicture,
                    creatorRanking: creator.creatorRanking
                },
                currentRank: currentRank,
                rankingHistory: rankingHistory,
                historyDays: parseInt(days)
            }
        });

    } catch (error) {
        console.error("Error getting creator ranking:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get creator ranking",
            error: error.message
        });
    }
};

/**
 * Get current user's ranking (for authenticated creators)
 */
const getMyRanking = async (req, res) => {
    try {
        const userId = req.user._id;
        const { days = 30 } = req.query;

        // Check if user is a creator
        const user = await User.findById(userId);
        if (!user.isStreamCreator) {
            return res.status(403).json({
                status: 403,
                message: "Only creators can view ranking information"
            });
        }

        // Use the same logic as getCreatorRanking but for current user
        const rankingHistory = await RankingService.getCreatorRankingHistory(userId, parseInt(days));

        const today = new Date();
        const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());
        
        let currentRank = await Rank.findOne({
            creatorId: userId,
            rankDate: todayOnly
        }).populate('topVideo.videoId', 'title thumbnailUrl');

        if (!currentRank) {
            currentRank = await Rank.findOne({
                creatorId: userId
            })
            .sort({ rankDate: -1 })
            .populate('topVideo.videoId', 'title thumbnailUrl');
        }

        return res.status(200).json({
            status: 200,
            message: "Your ranking retrieved successfully",
            data: {
                creator: {
                    _id: user._id,
                    username: user.username,
                    profilePicture: user.profilePicture,
                    creatorRanking: user.creatorRanking
                },
                currentRank: currentRank,
                rankingHistory: rankingHistory,
                historyDays: parseInt(days)
            }
        });

    } catch (error) {
        console.error("Error getting user ranking:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get your ranking",
            error: error.message
        });
    }
};

/**
 * Get ranking statistics
 */
const getRankingStats = async (req, res) => {
    try {
        const { date } = req.query;
        let targetDate = new Date();
        
        if (date) {
            targetDate = new Date(date);
            if (isNaN(targetDate.getTime())) {
                return res.status(400).json({
                    status: 400,
                    message: "Invalid date format. Use YYYY-MM-DD"
                });
            }
        }

        const dateOnly = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());

        // Get ranking statistics
        const stats = await Rank.aggregate([
            {
                $match: { rankDate: dateOnly }
            },
            {
                $group: {
                    _id: null,
                    totalCreators: { $sum: 1 },
                    averageRank: { $avg: "$rank" },
                    totalViews: { $sum: "$dailyMetrics.totalViews" },
                    totalPurchases: { $sum: "$dailyMetrics.totalPurchases" },
                    totalDiamonds: { $sum: "$dailyMetrics.totalDiamondsEarned" },
                    rankDistribution: {
                        $push: "$rank"
                    }
                }
            }
        ]);

        let rankDistribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
        if (stats.length > 0 && stats[0].rankDistribution) {
            stats[0].rankDistribution.forEach(rank => {
                rankDistribution[rank] = (rankDistribution[rank] || 0) + 1;
            });
        }

        const result = stats.length > 0 ? {
            ...stats[0],
            rankDistribution,
            date: dateOnly.toISOString().split('T')[0]
        } : {
            totalCreators: 0,
            averageRank: 0,
            totalViews: 0,
            totalPurchases: 0,
            totalDiamonds: 0,
            rankDistribution,
            date: dateOnly.toISOString().split('T')[0]
        };

        return res.status(200).json({
            status: 200,
            message: "Ranking statistics retrieved successfully",
            data: result
        });

    } catch (error) {
        console.error("Error getting ranking stats:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get ranking statistics",
            error: error.message
        });
    }
};

module.exports = {
    calculateDailyRankings,
    getLeaderboard,
    getCreatorRanking,
    getMyRanking,
    getRankingStats
};
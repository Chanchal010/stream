const mongoose = require("mongoose");
const User = require("../Models/auth/user/user.model");
const Video = require("../Models/auth/user/video.model");
const VideoAnalytics = require("../Models/auth/user/video-analytics.model");
const Rank = require("../Models/auth/user/rank.model");

/**
 * Ranking Service
 * Handles daily ranking calculations for creators based on video performance
 */

class RankingService {
    /**
     * Calculate daily rankings for all creators
     * @param {Date} date - Date to calculate rankings for (defaults to today)
     * @returns {Promise<Object>} Ranking calculation results
     */
    static async calculateDailyRankings(date = new Date()) {
        try {
            const dateOnly = new Date(date.getFullYear(), date.getMonth(), date.getDate());
            console.log(`Starting daily ranking calculation for ${dateOnly.toISOString().split('T')[0]}`);

            // Step 1: Get all creators with video analytics for the day
            const creatorMetrics = await this.getCreatorDailyMetrics(dateOnly);
            
            if (creatorMetrics.length === 0) {
                console.log("No creator metrics found for the specified date");
                return { success: true, message: "No data to rank", totalCreators: 0 };
            }

            // Step 2: Calculate scores and rankings
            const rankedCreators = await this.calculateRankScores(creatorMetrics, dateOnly);

            // Step 3: Save rankings to database
            const savedRankings = await this.saveRankings(rankedCreators, dateOnly);

            // Step 4: Update user profiles with current rankings
            await this.updateUserRankings(rankedCreators);

            console.log(`Daily ranking calculation completed. Ranked ${rankedCreators.length} creators`);

            return {
                success: true,
                date: dateOnly,
                totalCreators: rankedCreators.length,
                rankings: savedRankings
            };

        } catch (error) {
            console.error("Error calculating daily rankings:", error);
            throw error;
        }
    }

    /**
     * Get daily metrics for all creators
     * @param {Date} date - Date to get metrics for
     * @returns {Promise<Array>} Creator metrics array
     */
    static async getCreatorDailyMetrics(date) {
        return await VideoAnalytics.aggregate([
            {
                $match: {
                    date: date
                }
            },
            {
                $group: {
                    _id: "$creatorId",
                    totalViews: { $sum: "$dailyMetrics.views" },
                    totalPurchases: { $sum: "$dailyMetrics.purchases" },
                    totalDiamondsEarned: { $sum: "$dailyMetrics.diamondsEarned" },
                    activeVideos: { $sum: 1 },
                    videos: {
                        $push: {
                            videoId: "$videoId",
                            views: "$dailyMetrics.views",
                            purchases: "$dailyMetrics.purchases",
                            diamondsEarned: "$dailyMetrics.diamondsEarned"
                        }
                    }
                }
            },
            {
                $lookup: {
                    from: "users",
                    localField: "_id",
                    foreignField: "_id",
                    as: "creator"
                }
            },
            {
                $match: {
                    "creator.isStreamCreator": true
                }
            },
            {
                $project: {
                    creatorId: "$_id",
                    totalViews: 1,
                    totalPurchases: 1,
                    totalDiamondsEarned: 1,
                    activeVideos: 1,
                    videos: 1,
                    creator: { $arrayElemAt: ["$creator", 0] }
                }
            }
        ]);
    }

    /**
     * Calculate rank scores for creators
     * @param {Array} creatorMetrics - Array of creator metrics
     * @param {Date} date - Date for ranking
     * @returns {Promise<Array>} Ranked creators with scores
     */
    static async calculateRankScores(creatorMetrics, date) {
        // Calculate max values for normalization
        const maxViews = Math.max(...creatorMetrics.map(c => c.totalViews));
        const maxPurchases = Math.max(...creatorMetrics.map(c => c.totalPurchases));
        const maxDiamonds = Math.max(...creatorMetrics.map(c => c.totalDiamondsEarned));

        // Weights for different metrics (can be adjusted)
        const weights = {
            views: 0.3,
            purchases: 0.4,
            diamonds: 0.3
        };

        // Calculate scores for each creator
        const scoredCreators = creatorMetrics.map(creator => {
            // Normalize scores (0-100)
            const viewsScore = maxViews > 0 ? (creator.totalViews / maxViews) * 100 : 0;
            const purchasesScore = maxPurchases > 0 ? (creator.totalPurchases / maxPurchases) * 100 : 0;
            const diamondsScore = maxDiamonds > 0 ? (creator.totalDiamondsEarned / maxDiamonds) * 100 : 0;

            // Calculate weighted total score
            const totalScore = (
                viewsScore * weights.views +
                purchasesScore * weights.purchases +
                diamondsScore * weights.diamonds
            );

            // Find top performing video
            const topVideo = creator.videos.reduce((best, current) => {
                const currentScore = current.views + (current.purchases * 2) + (current.diamondsEarned * 0.1);
                const bestScore = best.views + (best.purchases * 2) + (best.diamondsEarned * 0.1);
                return currentScore > bestScore ? current : best;
            }, creator.videos[0]);

            return {
                ...creator,
                scores: {
                    viewsScore,
                    purchasesScore,
                    diamondsScore,
                    totalScore
                },
                topVideo
            };
        });

        // Sort by total score (descending)
        scoredCreators.sort((a, b) => b.scores.totalScore - a.scores.totalScore);

        // Assign ranks (1-5 stars) and positions
        const totalCreators = scoredCreators.length;
        
        return scoredCreators.map((creator, index) => {
            const position = index + 1;
            const percentileRank = ((totalCreators - index) / totalCreators) * 100;
            
            // Assign star rating based on percentile
            let rank;
            if (percentileRank >= 90) rank = 5;
            else if (percentileRank >= 75) rank = 4;
            else if (percentileRank >= 50) rank = 3;
            else if (percentileRank >= 25) rank = 2;
            else rank = 1;

            return {
                ...creator,
                rank,
                position,
                percentileRank,
                totalCreators
            };
        });
    }

    /**
     * Save rankings to database
     * @param {Array} rankedCreators - Array of ranked creators
     * @param {Date} date - Date for ranking
     * @returns {Promise<Array>} Saved ranking records
     */
    static async saveRankings(rankedCreators, date) {
        const rankingPromises = rankedCreators.map(async (creator) => {
            // Get video details for top video
            let topVideoDetails = null;
            if (creator.topVideo && creator.topVideo.videoId) {
                const video = await Video.findById(creator.topVideo.videoId, 'title');
                topVideoDetails = {
                    videoId: creator.topVideo.videoId,
                    title: video ? video.title : 'Unknown',
                    views: creator.topVideo.views,
                    purchases: creator.topVideo.purchases,
                    diamondsEarned: creator.topVideo.diamondsEarned
                };
            }

            const rankData = {
                creatorId: creator.creatorId,
                rankDate: date,
                dailyMetrics: {
                    totalViews: creator.totalViews,
                    totalPurchases: creator.totalPurchases,
                    totalDiamondsEarned: creator.totalDiamondsEarned,
                    activeVideos: creator.activeVideos
                },
                topVideo: topVideoDetails,
                rank: creator.rank,
                rankCalculation: {
                    viewsScore: creator.scores.viewsScore,
                    purchasesScore: creator.scores.purchasesScore,
                    diamondsScore: creator.scores.diamondsScore,
                    totalScore: creator.scores.totalScore,
                    percentileRank: creator.percentileRank
                },
                position: creator.position,
                totalCreators: creator.totalCreators
            };

            // Use upsert to handle duplicate dates
            return await Rank.findOneAndUpdate(
                { creatorId: creator.creatorId, rankDate: date },
                rankData,
                { upsert: true, new: true }
            );
        });

        return await Promise.all(rankingPromises);
    }

    /**
     * Update user profiles with current rankings
     * @param {Array} rankedCreators - Array of ranked creators
     * @returns {Promise<void>}
     */
    static async updateUserRankings(rankedCreators) {
        const updatePromises = rankedCreators.map(async (creator) => {
            const user = await User.findById(creator.creatorId);
            if (!user || !user.isStreamCreator) return;

            // Initialize creatorRanking if it doesn't exist
            if (!user.creatorRanking) {
                user.creatorRanking = {
                    currentRank: 1,
                    bestRank: 1,
                    totalDaysRanked: 0,
                    averageRank: 1,
                    performanceMetrics: {
                        totalViews: 0,
                        totalPurchases: 0,
                        totalDiamondsFromVideos: 0
                    }
                };
            }

            // Update current ranking info
            user.creatorRanking.currentRank = creator.rank;
            user.creatorRanking.lastRankDate = new Date();
            user.creatorRanking.currentPosition = creator.position;
            user.creatorRanking.totalDaysRanked += 1;

            // Update best rank if current is better
            if (creator.rank > user.creatorRanking.bestRank) {
                user.creatorRanking.bestRank = creator.rank;
                user.creatorRanking.bestRankDate = new Date();
            }

            // Update performance metrics
            user.creatorRanking.performanceMetrics.totalViews += creator.totalViews;
            user.creatorRanking.performanceMetrics.totalPurchases += creator.totalPurchases;
            user.creatorRanking.performanceMetrics.totalDiamondsFromVideos += creator.totalDiamondsEarned;

            // Calculate average rank
            const allRanks = await Rank.find({ creatorId: creator.creatorId }, 'rank');
            if (allRanks.length > 0) {
                const avgRank = allRanks.reduce((sum, r) => sum + r.rank, 0) / allRanks.length;
                user.creatorRanking.averageRank = Math.round(avgRank * 100) / 100;
            }

            await user.save();
        });

        await Promise.all(updatePromises);
    }

    /**
     * Get current leaderboard
     * @param {Date} date - Date to get leaderboard for (defaults to today)
     * @param {Number} limit - Number of top creators to return
     * @returns {Promise<Array>} Leaderboard data
     */
    static async getLeaderboard(date = new Date(), limit = 50) {
        const dateOnly = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        
        return await Rank.find({ rankDate: dateOnly })
            .sort({ position: 1 })
            .limit(limit)
            .populate('creatorId', 'username profilePicture')
            .populate('topVideo.videoId', 'title thumbnailUrl')
            .lean();
    }

    /**
     * Get creator ranking history
     * @param {String} creatorId - Creator ID
     * @param {Number} days - Number of days to look back
     * @returns {Promise<Array>} Ranking history
     */
    static async getCreatorRankingHistory(creatorId, days = 30) {
        const endDate = new Date();
        const startDate = new Date(endDate.getTime() - (days * 24 * 60 * 60 * 1000));
        
        return await Rank.find({
            creatorId: new mongoose.Types.ObjectId(creatorId),
            rankDate: { $gte: startDate, $lte: endDate }
        })
        .sort({ rankDate: -1 })
        .lean();
    }
}

module.exports = RankingService;
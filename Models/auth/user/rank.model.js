const mongoose = require("mongoose");

const rankSchema = new mongoose.Schema(
    {
        creatorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        // Date for which this ranking is calculated
        rankDate: {
            type: Date,
            required: true
        },
        // Daily performance metrics
        dailyMetrics: {
            // Total views across all videos for this day
            totalViews: {
                type: Number,
                default: 0
            },
            // Total purchases across all videos for this day
            totalPurchases: {
                type: Number,
                default: 0
            },
            // Total diamonds earned from video purchases this day
            totalDiamondsEarned: {
                type: Number,
                default: 0
            },
            // Number of unique videos that got views/purchases
            activeVideos: {
                type: Number,
                default: 0
            }
        },
        // Top performing video for this day
        topVideo: {
            videoId: {
                type: mongoose.Schema.Types.ObjectId,
                ref: "Video"
            },
            title: String,
            views: {
                type: Number,
                default: 0
            },
            purchases: {
                type: Number,
                default: 0
            },
            diamondsEarned: {
                type: Number,
                default: 0
            }
        },
        // Calculated rank (1-5 stars)
        rank: {
            type: Number,
            min: 1,
            max: 5,
            required: true
        },
        // Rank calculation details
        rankCalculation: {
            // Score components
            viewsScore: {
                type: Number,
                default: 0
            },
            purchasesScore: {
                type: Number,
                default: 0
            },
            diamondsScore: {
                type: Number,
                default: 0
            },
            // Final combined score
            totalScore: {
                type: Number,
                default: 0
            },
            // Percentile rank among all creators for this day
            percentileRank: {
                type: Number,
                default: 0
            }
        },
        // Position in daily leaderboard
        position: {
            type: Number,
            default: 0
        },
        // Total creators ranked on this day
        totalCreators: {
            type: Number,
            default: 0
        }
    },
    { timestamps: true, versionKey: false }
);

// Compound index for efficient queries
rankSchema.index({ creatorId: 1, rankDate: -1 });
rankSchema.index({ rankDate: -1, rank: -1 });
rankSchema.index({ rankDate: -1, position: 1 });

// Ensure one rank record per creator per day
rankSchema.index({ creatorId: 1, rankDate: 1 }, { unique: true });

const Rank = mongoose.model("Rank", rankSchema);
module.exports = Rank;
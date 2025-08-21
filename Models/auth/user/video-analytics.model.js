const mongoose = require("mongoose");

const videoAnalyticsSchema = new mongoose.Schema(
    {
        // Video reference
        videoId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Video",
            required: true
        },
        // Creator reference
        creatorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        // Date for analytics (YYYY-MM-DD format)
        date: {
            type: Date,
            required: true
        },
        // Daily metrics
        dailyMetrics: {
            // Views for this specific day
            views: {
                type: Number,
                default: 0
            },
            // Purchases for this specific day
            purchases: {
                type: Number,
                default: 0
            },
            // Diamonds earned from purchases this day
            diamondsEarned: {
                type: Number,
                default: 0
            },
            // Unique viewers (if we want to track this later)
            uniqueViewers: {
                type: Number,
                default: 0
            }
        },
        // Hourly breakdown (optional for detailed analytics)
        hourlyBreakdown: [{
            hour: {
                type: Number,
                min: 0,
                max: 23
            },
            views: {
                type: Number,
                default: 0
            },
            purchases: {
                type: Number,
                default: 0
            }
        }]
    },
    { timestamps: true, versionKey: false }
);

// Compound indexes for efficient queries
videoAnalyticsSchema.index({ videoId: 1, date: -1 });
videoAnalyticsSchema.index({ creatorId: 1, date: -1 });
videoAnalyticsSchema.index({ date: -1 });

// Ensure one analytics record per video per day
videoAnalyticsSchema.index({ videoId: 1, date: 1 }, { unique: true });

// Static method to record a view
videoAnalyticsSchema.statics.recordView = async function(videoId, creatorId, date = new Date()) {
    const dateOnly = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    
    return await this.findOneAndUpdate(
        { videoId, date: dateOnly },
        {
            $inc: { 'dailyMetrics.views': 1 },
            $setOnInsert: { 
                videoId, 
                creatorId, 
                date: dateOnly 
            }
        },
        { upsert: true, new: true }
    );
};

// Static method to record a purchase
videoAnalyticsSchema.statics.recordPurchase = async function(videoId, creatorId, diamondsEarned, date = new Date()) {
    const dateOnly = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    
    return await this.findOneAndUpdate(
        { videoId, date: dateOnly },
        {
            $inc: { 
                'dailyMetrics.purchases': 1,
                'dailyMetrics.diamondsEarned': diamondsEarned
            },
            $setOnInsert: { 
                videoId, 
                creatorId, 
                date: dateOnly 
            }
        },
        { upsert: true, new: true }
    );
};

// Static method to get daily analytics for a creator
videoAnalyticsSchema.statics.getCreatorDailyAnalytics = async function(creatorId, date = new Date()) {
    const dateOnly = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    
    return await this.aggregate([
        {
            $match: {
                creatorId: new mongoose.Types.ObjectId(creatorId),
                date: dateOnly
            }
        },
        {
            $group: {
                _id: null,
                totalViews: { $sum: '$dailyMetrics.views' },
                totalPurchases: { $sum: '$dailyMetrics.purchases' },
                totalDiamondsEarned: { $sum: '$dailyMetrics.diamondsEarned' },
                activeVideos: { $sum: 1 },
                videos: {
                    $push: {
                        videoId: '$videoId',
                        views: '$dailyMetrics.views',
                        purchases: '$dailyMetrics.purchases',
                        diamondsEarned: '$dailyMetrics.diamondsEarned'
                    }
                }
            }
        }
    ]);
};

const VideoAnalytics = mongoose.model("VideoAnalytics", videoAnalyticsSchema);
module.exports = VideoAnalytics;
const mongoose = require("mongoose");

const videoSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        title: {
            type: String,
            required: true,
            trim: true
        },
        description: {
            type: String,
            default: ""
        },
        videoUrl: {
            type: String,
            required: true
        },
        thumbnailUrl: {
            type: String,
            default: null
        },
        duration: {
            type: Number,
            default: 0
        },
        views: {
            type: Number,
            default: 0
        },
        isPaid: {
            type: Boolean,
            default: true
        },
        price: {
            type: Number,
            default: 0 // Free by default, will be used when payment is implemented
        },
        priceDiamonds: {
            type: Number,
            default: 100 // Default price in diamonds
        },
        // Keep this field for backward compatibility, but it will be deprecated
        isFanClubOnly: {
            type: Boolean,
            default: false
        },
        fanClubMemberCount: {
            type: Number,
            default: 0
        },
        favoriteCount: {
            type: Number,
            default: 0
        },
        purchaseCount: {
            type: Number,
            default: 0
        },
        status: {
            type: String,
            enum: ['processing', 'ready', 'failed'],
            default: 'processing'
        }
    },
    { timestamps: true, versionKey: false }
);

// Adding indexes for better query performance
videoSchema.index({ userId: 1 });
videoSchema.index({ createdAt: -1 });
videoSchema.index({ isPaid: 1 });
videoSchema.index({ isFanClubOnly: 1 }); // Keep for backward compatibility

const Video = mongoose.model("Video", videoSchema);
module.exports = Video; 
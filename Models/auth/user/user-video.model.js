const mongoose = require("mongoose");

const userVideoSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        creatorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        isFanClubMember: {
            type: Boolean,
            default: false
        },
        joinedFanClubAt: {
            type: Date,
            default: null
        },
        favoriteVideos: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: "Video"
        }]
    },
    { timestamps: true, versionKey: false }
);

// Add composite index for faster lookups
userVideoSchema.index({ userId: 1, creatorId: 1 }, { unique: true });

const UserVideo = mongoose.model("UserVideo", userVideoSchema);
module.exports = UserVideo; 
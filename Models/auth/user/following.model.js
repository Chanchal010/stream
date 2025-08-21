const mongoose = require("mongoose");

const followingSchema = new mongoose.Schema({
    follower: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    following: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    followedAt: {
        type: Date,
        default: Date.now,
        index: true
    },
    isActive: {
        type: Boolean,
        default: true
    },
    // Additional data for better handling
    followerData: {
        username: String,
        profilePicture: String,
        isStreamCreator: Boolean
    },
    followingData: {
        username: String,
        profilePicture: String,
        isStreamCreator: Boolean
    },
    notificationSent: {
        type: Boolean,
        default: false
    }
}, {
    timestamps: true, versionKey: false 
});

// Compound index to prevent duplicate follows
followingSchema.index({ follower: 1, following: 1 }, { unique: true });

// Index for quick follower/following counts
followingSchema.index({ follower: 1, isActive: 1 });
followingSchema.index({ following: 1, isActive: 1 });

// Methods
followingSchema.statics.getFollowersCount = async function(userId) {
    return await this.countDocuments({ following: userId, isActive: true });
};

followingSchema.statics.getFollowingCount = async function(userId) {
    return await this.countDocuments({ follower: userId, isActive: true });
};

followingSchema.statics.isFollowing = async function(followerId, followingId) {
    const follow = await this.findOne({ 
        follower: followerId, 
        following: followingId, 
        isActive: true 
    });
    return !!follow;
};

module.exports = mongoose.model("Following", followingSchema);

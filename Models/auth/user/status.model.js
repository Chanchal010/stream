const mongoose = require("mongoose");

const statusSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    type: {
        type: String,
        enum: ["image", "video"],
        required: true
    },
    mediaUrl: {
        type: String,
        required: true,
        validate: {
            validator: function(v) {
                // Validate URL format
                return /^https?:\/\/.+/.test(v);
            },
            message: 'Media URL must be a valid HTTP/HTTPS URL'
        }
    },
    thumbnailUrl: {
        type: String, // For videos - optional
        validate: {
            validator: function(v) {
                return !v || /^https?:\/\/.+/.test(v);
            },
            message: 'Thumbnail URL must be a valid HTTP/HTTPS URL'
        }
    },
    caption: {
        type: String,
        maxlength: 500
    },
    backgroundColor: {
        type: String,
        default: "#000000"
    },
    duration: {
        type: Number, // For videos, in seconds
        default: 0
    },
    // File metadata (optional, for display purposes)
    fileMetadata: {
        originalName: String,
        fileSize: Number,
        mimeType: String,
        uploadedAt: Date
    },
    // Visibility settings
    isActive: {
        type: Boolean,
        default: true
    },
    expiresAt: {
        type: Date,
        required: true,
        index: true
    },
    // User data for quick access
    userData: {
        username: String,
        profilePicture: String,
        isStreamCreator: Boolean
    },
    // Status analytics
    viewCount: {
        type: Number,
        default: 0
    },
    views: [{
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        },
        viewedAt: {
            type: Date,
            default: Date.now
        },
        userData: {
            username: String,
            profilePicture: String
        }
    }],
    // Admin fields
    isReported: {
        type: Boolean,
        default: false
    },
    reportCount: {
        type: Number,
        default: 0
    },
    adminNotes: String
}, {
    timestamps: true
});

// TTL index to automatically delete expired statuses
statusSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Index for active statuses
statusSchema.index({ user: 1, isActive: 1, expiresAt: 1 });

// Methods remain the same
statusSchema.methods.addView = async function(viewerId, viewerData) {
    const existingView = this.views.find(view => 
        view.user && view.user.toString() === viewerId.toString()
    );

    if (!existingView) {
        this.views.push({
            user: viewerId,
            viewedAt: new Date(),
            userData: viewerData
        });
        this.viewCount += 1;
        await this.save();
    }
};

statusSchema.statics.getActiveStatusesForUser = async function(userId) {
    return await this.find({
        user: userId,
        isActive: true,
        expiresAt: { $gt: new Date() }
    }).sort({ createdAt: -1 });
};

statusSchema.statics.getStatusesFromFollowing = async function(userId, followingIds) {
    return await this.find({
        user: { $in: followingIds },
        isActive: true,
        expiresAt: { $gt: new Date() }
    })
    .populate('user', 'username profilePicture isStreamCreator')
    .sort({ createdAt: -1 });
};

module.exports = mongoose.model("Status", statusSchema);

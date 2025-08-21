const mongoose = require("mongoose");

const videoPurchaseSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        video: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Video",
            required: true
        },
        diamondsPaid: {
            type: Number,
            required: true,
            min: 0
        },
        purchaseDate: {
            type: Date,
            default: Date.now
        }
    },
    { timestamps: true, versionKey: false }
);

// Create a compound index to ensure a user can only purchase a specific video once
// This allows a user to purchase multiple videos from the same creator
videoPurchaseSchema.index({ user: 1, video: 1 }, { unique: true });

// Set the collection name explicitly to avoid any naming conflicts
const VideoPurchase = mongoose.model("VideoPurchase", videoPurchaseSchema, "video_purchases");
module.exports = VideoPurchase; 
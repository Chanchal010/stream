const mongoose = require("mongoose");

const transactionSchema = new mongoose.Schema(
    {
        // Transaction type: PURCHASE, GIFT, VIDEO_PURCHASE, WITHDRAWAL, ADMIN_ADJUSTMENT, VIDEO_CALL, AUDIO_CALL, MESSAGING
        type: {
            type: String,
            required: true,
            enum: ["PURCHASE", "GIFT", "VIDEO_PURCHASE", "WITHDRAWAL", "ADMIN_ADJUSTMENT", "VIDEO_CALL", "AUDIO_CALL", "MESSAGING","LIVE_STREAM", ]
        },
        // User who initiated the transaction (sender for GIFT, recipient for PURCHASE)
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        // For GIFT and VIDEO_PURCHASE types, the creator who received the gift/payment
        recipient: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        },
        // For GIFT type, the stream on which gift was given
        stream: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Stream"
        },
        // For VIDEO_PURCHASE type, the video that was purchased
        video: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Video"
        },
        // For GIFT type, the gift that was given
        gift: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Gift"
        },
        // Diamond count involved in the transaction
        diamondCount: {
            type: Number,
            required: true
        },
        // For PURCHASE type, the price paid
        amount: {
            type: Number
        },
        // For PURCHASE type, the currency used
        currency: {
            type: String,
            default: "INR"
        },
        // Payment gateway reference for PURCHASE type
        paymentReference: {
            type: String
        },
        // Transaction status
        status: {
            type: String,
            required: true,
            enum: ["PENDING", "COMPLETED", "FAILED", "CANCELLED"],
            default: "COMPLETED"
        },
        // Additional notes or description
        description: {
            type: String
        },
        // For communication services (VIDEO_CALL, AUDIO_CALL, MESSAGING)
        communicationDetails: {
            // Duration in seconds for call services
            durationInSeconds: {
                type: Number
            },
            // Time unit used for charging (e.g., 10 seconds)
            timeUnit: {
                type: Number
            },
            // Number of time units charged
            timeUnits: {
                type: Number
            },
            // Charges per time unit
            chargesPerUnit: {
                type: Number
            },
            // Service type for reference
            serviceType: {
                type: String,
                enum: ["videoCall", "audioCall", "messaging","liveStream"]
            }
        }
    },
    { timestamps: true, versionKey: false }
);

// Indexes for faster queries
transactionSchema.index({ user: 1 });
transactionSchema.index({ recipient: 1 });
transactionSchema.index({ type: 1 });
transactionSchema.index({ createdAt: -1 });

const Transaction = mongoose.model("Transaction", transactionSchema);
module.exports = Transaction; 
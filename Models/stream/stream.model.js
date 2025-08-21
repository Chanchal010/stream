const mongoose = require("mongoose");

const streamSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    title: {
        type: String,
        required: true
    },
    caption: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "Category",
        required: true
    }],
    time: {
        type: Date,
        required: true
    },
    date: {
        type: Date,
        required: true
    },
    streamImage: {
        type: String,
        default: null
    },
    streamKey: {
        type: String,
        unique: true,
        sparse: true
    },
    streamStatus: {
        type: String,
        enum: ['scheduled', 'live', 'ended', 'cancelled'],
        default: 'scheduled'
    },
    currentToken: {
        type: String,
        default: null
    },
    tokenExpiresAt: {
        type: Date,
        default: null
    },
    currentAuthSign: {
        type: String,
        default: null
    },
    currentAuthExpire: {
        type: Date,
        default: null
    },
    rtmpUrl: {
        type: String
    },
    playbackUrls: {
        hls: String,
        rtmp: String,
        flv: String,
        dash: String
    },
    isRecorded: {
        type: Boolean,
        default: false
    },
    videoFile: {
        type: String,
        default: null
    },
    duration: {
        type: Number,
        default: null
    },
    processingStatus: {
        type: String,
        enum: ['pending', 'processing', 'ready', 'failed'],
        default: 'pending'
    },
    // Soft delete field - when true, stream is hidden from most APIs but preserved in database
    isDeleted: {
        type: Boolean,
        default: false
    },
    // Track when the stream was soft deleted
    deletedAt: {
        type: Date,
        default: null
    },
      // Enhanced scheduling fields
    scheduledStartTime: { 
        type: Date, 
        required: function() { return this.isRecorded; }
    },
    actualStartTime: { type: Date },
    streamEndTime: { type: Date },
    
    // Time-aware live streaming fields
    liveStartTime: {
        type: Date,
        default: null
    },
    liveEndTime: {
        type: Date,
        default: null
    },
    isLive: {
        type: Boolean,
        default: false
    },

    // Live simulation tracking (enhanced for time-aware streaming)
    liveSimulation: {
        isActive: { type: Boolean, default: false },
        startedAt: { type: Date },
        currentPosition: { type: Number, default: 0 }, // seconds
        remainingDuration: { type: Number }, // seconds
        autoEndTimeoutId: { type: String } // timeout reference
    },
    // Add to Models/stream/stream.model.js
    processingStage: {
        type: String,
        enum: ['pending', 'transcoding', 'uploading', 'completed', 'failed'],
        default: 'pending'
    },
    processedAt: {
        type: Date
    },
    s3UploadStatus: {
        type: String,
        enum: ['pending', 'in_progress', 'completed', 'failed', 'not_required'],
        default: 'pending'
    },
    errorMessage: {
        type: String
    },
    failedAt: {
        type: Date
    }

}, { timestamps: true, versionKey: false })

// Add indexes for better query performance
streamSchema.index({ isDeleted: 1 });
streamSchema.index({ streamStatus: 1, isDeleted: 1 });
streamSchema.index({ user: 1, isDeleted: 1 });
streamSchema.index({ createdAt: -1, isDeleted: 1 });

const Stream = mongoose.model("Stream", streamSchema);
module.exports = Stream;
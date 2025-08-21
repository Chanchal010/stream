/**
 * Time-Aware Live Stream Controller
 * Handles time-synchronized live streaming operations
 */

const Stream = require('../../Models/stream/stream.model');
const TimeAwareLiveManager = require('../../utils/time-aware-live-manager');
const { validateObjectId } = require('../../utils/validation');

/**
 * Start a time-aware live stream
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const startTimeAwareLiveStream = async (req, res) => {
    try {
        const { streamId } = req.params;
        const { liveStartTime, duration } = req.body;

        // Validate stream ID
        if (!validateObjectId(streamId)) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: "Invalid stream ID"
            });
        }

        // Find the stream
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                success: false,
                message: "Stream not found"
            });
        }

        // Validate stream is ready for live streaming
        if (stream.isRecorded && stream.processingStatus !== 'ready') {
            return res.status(400).json({
                status: 400,
                success: false,
                message: "Stream is not ready for live streaming. Processing status: " + stream.processingStatus
            });
        }

        // Parse live start time if provided
        let parsedLiveStartTime = null;
        if (liveStartTime) {
            parsedLiveStartTime = new Date(liveStartTime);
            if (isNaN(parsedLiveStartTime.getTime())) {
                return res.status(400).json({
                    status: 400,
                    success: false,
                    message: "Invalid liveStartTime format. Use ISO 8601 format."
                });
            }
        }

        // Use stream duration if not provided
        const streamDuration = duration || stream.duration;
        if (!streamDuration) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: "Duration is required for live streaming"
            });
        }

        // Start the time-aware live stream
        const result = await TimeAwareLiveManager.startLiveStream(
            streamId, 
            streamDuration, 
            parsedLiveStartTime
        );

        if (result.success) {
            return res.status(200).json({
                status: 200,
                success: true,
                message: "Time-aware live stream started successfully",
                data: {
                    streamId: result.streamId,
                    liveStartTime: result.liveStartTime,
                    liveEndTime: result.liveEndTime,
                    duration: result.duration,
                    isLive: true
                }
            });
        } else {
            return res.status(500).json({
                status: 500,
                success: false,
                message: "Failed to start time-aware live stream",
                error: result.error
            });
        }

    } catch (error) {
        console.error('❌ Error starting time-aware live stream:', error);
        return res.status(500).json({
            status: 500,
            success: false,
            message: "Internal server error",
            error: error.message
        });
    }
};

/**
 * Stop a time-aware live stream
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const stopTimeAwareLiveStream = async (req, res) => {
    try {
        const { streamId } = req.params;

        // Validate stream ID
        if (!validateObjectId(streamId)) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: "Invalid stream ID"
            });
        }

        // Check if stream exists and is live
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                success: false,
                message: "Stream not found"
            });
        }

        if (!stream.isLive) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: "Stream is not currently live"
            });
        }

        // Stop the live stream
        await TimeAwareLiveManager.endLiveStream(streamId);

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Time-aware live stream stopped successfully",
            data: {
                streamId,
                stoppedAt: new Date(),
                isLive: false
            }
        });

    } catch (error) {
        console.error('❌ Error stopping time-aware live stream:', error);
        return res.status(500).json({
            status: 500,
            success: false,
            message: "Internal server error",
            error: error.message
        });
    }
};

/**
 * Get current position for a live stream (for late joiners)
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const getCurrentPosition = async (req, res) => {
    try {
        const { streamId } = req.params;

        // Validate stream ID
        if (!validateObjectId(streamId)) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: "Invalid stream ID"
            });
        }

        // Get current position information
        const positionInfo = await TimeAwareLiveManager.getCurrentPosition(streamId);

        if (!positionInfo.isLive) {
            return res.status(404).json({
                status: 404,
                success: false,
                message: positionInfo.error || "Stream is not currently live",
                data: {
                    isLive: false,
                    hasEnded: positionInfo.hasEnded || false
                }
            });
        }

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Current position retrieved successfully",
            data: positionInfo
        });

    } catch (error) {
        console.error('❌ Error getting current position:', error);
        return res.status(500).json({
            status: 500,
            success: false,
            message: "Internal server error",
            error: error.message
        });
    }
};

/**
 * Get time-aware live streams
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const getTimeAwareLiveStreams = async (req, res) => {
    try {
        const liveStreams = await TimeAwareLiveManager.getLiveStreamsWithTimeInfo();

        return res.status(200).json({
            status: 200,
            success: true,
            total: liveStreams.length,
            message: "Time-aware live streams retrieved successfully",
            data: liveStreams
        });

    } catch (error) {
        console.error('❌ Error getting time-aware live streams:', error);
        return res.status(500).json({
            status: 500,
            success: false,
            message: "Internal server error",
            error: error.message
        });
    }
};

/**
 * Get live stream statistics
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const getLiveStreamStats = async (req, res) => {
    try {
        const activeStreamsCount = TimeAwareLiveManager.getActiveStreamsCount();
        
        // Get additional stats from database
        const totalLiveStreams = await Stream.countDocuments({
            isLive: true,
            isDeleted: { $ne: true }
        });

        const totalScheduledStreams = await Stream.countDocuments({
            streamStatus: 'scheduled',
            isDeleted: { $ne: true }
        });

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Live stream statistics retrieved successfully",
            data: {
                activeStreamsCount,
                totalLiveStreams,
                totalScheduledStreams,
                timestamp: new Date()
            }
        });

    } catch (error) {
        console.error('❌ Error getting live stream stats:', error);
        return res.status(500).json({
            status: 500,
            success: false,
            message: "Internal server error",
            error: error.message
        });
    }
};

module.exports = {
    startTimeAwareLiveStream,
    stopTimeAwareLiveStream,
    getCurrentPosition,
    getTimeAwareLiveStreams,
    getLiveStreamStats
};

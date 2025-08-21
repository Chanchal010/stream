/**
 * Stream Scheduler
 * Handles scheduling and lifecycle management of recorded streams
 * Enhanced with time-aware live streaming capabilities
 */

const Stream = require("../Models/stream/stream.model");
const TimeAwareLiveManager = require("./time-aware-live-manager");

class StreamScheduler {
    constructor() {
        this.activeSchedules = new Map(); // Track active timeouts
        this.scheduledStreams = new Map(); // Track scheduled streams
    }

    /**
     * Schedule stream activation at the specified time
     * @param {String} streamId - Stream ID
     * @param {Date} scheduledStartTime - When to activate the stream
     * @param {Number} duration - Stream duration in seconds
     * @returns {String} - Schedule ID for cancellation
     */
    scheduleStreamActivation(streamId, scheduledStartTime, duration) {
        const now = new Date();
        const delay = scheduledStartTime.getTime() - now.getTime();

        if (delay <= 0) {
            console.log(`Stream ${streamId} scheduled time has passed, activating immediately`);
            this.activateScheduledStream(streamId, duration);
            return null;
        }

        console.log(`Stream ${streamId} scheduled to go live in ${Math.floor(delay / 1000)} seconds`);

        const timeoutId = setTimeout(() => {
            this.activateScheduledStream(streamId, duration);
            this.activeSchedules.delete(streamId);
        }, delay);

        // Store the timeout for potential cancellation
        this.activeSchedules.set(streamId, timeoutId);
        this.scheduledStreams.set(streamId, {
            scheduledStartTime,
            duration,
            timeoutId: timeoutId.toString()
        });

        return timeoutId.toString();
    }

    /**
     * Activate a scheduled stream (simulate going live) - Enhanced with time-aware streaming
     * @param {String} streamId - Stream ID
     * @param {Number} duration - Stream duration in seconds
     * @param {Date} liveStartTime - Optional specific start time (defaults to now)
     */
    async activateScheduledStream(streamId, duration, liveStartTime = null) {
        try {
            console.log(`✅ Activating scheduled stream with time-aware features: ${streamId}`);

            const stream = await Stream.findById(streamId);
            if (!stream || stream.processingStatus !== 'ready') {
                console.error(`Stream ${streamId} not ready for activation`);
                return;
            }

            // Use TimeAwareLiveManager for enhanced live streaming
            const result = await TimeAwareLiveManager.startLiveStream(streamId, duration, liveStartTime);

            if (result.success) {
                console.log(`🎥 Time-aware live stream ${streamId} started successfully!`);
                console.log(`📅 Live Start: ${result.liveStartTime.toISOString()}`);
                console.log(`📅 Live End: ${result.liveEndTime.toISOString()}`);
            } else {
                console.error(`❌ Failed to start time-aware live stream ${streamId}:`, result.error);
            }

            // Clean up from scheduled streams
            this.scheduledStreams.delete(streamId);

        } catch (error) {
            console.error(`Error activating scheduled stream ${streamId}:`, error);
        }
    }

    /**
     * End a scheduled stream and mark as deleted - Enhanced with time-aware streaming
     * @param {String} streamId - Stream ID
     */
    async endScheduledStream(streamId) {
        try {
            console.log(`🔴 Ending scheduled stream with time-aware features: ${streamId}`);

            // Use TimeAwareLiveManager for proper cleanup
            await TimeAwareLiveManager.endLiveStream(streamId);

            console.log(`✅ Time-aware live stream ${streamId} has ended and been removed from listings`);

        } catch (error) {
            console.error(`Error ending scheduled stream ${streamId}:`, error);
        }
    }

    /**
     * Cancel a scheduled stream activation
     * @param {String} streamId - Stream ID
     * @returns {Boolean} - Whether cancellation was successful
     */
    cancelScheduledActivation(streamId) {
        const timeoutId = this.activeSchedules.get(streamId);
        if (timeoutId) {
            clearTimeout(timeoutId);
            this.activeSchedules.delete(streamId);
            this.scheduledStreams.delete(streamId);
            console.log(`Cancelled scheduled activation for stream: ${streamId}`);
            return true;
        }
        return false;
    }

    /**
     * Get information about a scheduled stream
     * @param {String} streamId - Stream ID
     * @returns {Object|null} - Schedule information or null if not found
     */
    getScheduleInfo(streamId) {
        return this.scheduledStreams.get(streamId) || null;
    }

    /**
     * Get all active schedules
     * @returns {Map} - Map of streamId to schedule info
     */
    getAllSchedules() {
        return new Map(this.scheduledStreams);
    }

    /**
     * Clean up expired schedules
     */
    cleanupExpiredSchedules() {
        const now = new Date();
        for (const [streamId, scheduleInfo] of this.scheduledStreams) {
            if (scheduleInfo.scheduledStartTime < now) {
                this.cancelScheduledActivation(streamId);
                console.log(`Cleaned up expired schedule for stream: ${streamId}`);
            }
        }
    }

    /**
     * Validate date and time format for scheduling
     * @param {String} date - Date string in dd/mm/yy or dd/mm/yyyy format
     * @param {String} time - Time string in 12-hour format (e.g., "03:30 PM")
     * @returns {Object} - Validation result with formattedDate, formattedTime, and scheduledStartTime
     */
    static validateAndParseSchedule(date, time) {
        // Parse and validate date
        let formattedDate;
        try {
            const dateParts = date.split('/');
            if (dateParts.length === 3) {
                const day = parseInt(dateParts[0], 10);
                const month = parseInt(dateParts[1], 10) - 1;
                let year;
                
                if (dateParts[2].length === 2) {
                    year = parseInt(`20${dateParts[2]}`, 10);
                } else if (dateParts[2].length === 4) {
                    year = parseInt(dateParts[2], 10);
                } else {
                    throw new Error("Invalid year format");
                }

                formattedDate = new Date(year, month, day);
            } else {
                throw new Error("Invalid date format");
            }

            if (isNaN(formattedDate.getTime())) {
                throw new Error("Invalid date");
            }
        } catch (error) {
            return {
                isValid: false,
                error: "Invalid date format. Please provide date in dd/mm/yy or dd/mm/yyyy format"
            };
        }

        // Parse and validate time
        let formattedTime;
        try {
            const timeRegex = /^(0?[1-9]|1[0-2]):([0-5][0-9])\s?(AM|PM)$/i;
            const match = time.match(timeRegex);
            
            if (match) {
                const hours = parseInt(match[1], 10);
                const minutes = parseInt(match[2], 10);
                const period = match[3].toUpperCase();
                
                let hour24 = hours;
                if (period === 'PM' && hours < 12) hour24 += 12;
                if (period === 'AM' && hours === 12) hour24 = 0;
                
                formattedTime = new Date();
                formattedTime.setHours(hour24, minutes, 0, 0);
            } else {
                throw new Error("Invalid time format");
            }
        } catch (error) {
            return {
                isValid: false,
                error: "Invalid time format. Please provide time in 12-hour format (e.g., 03:30 PM)"
            };
        }

        // Create combined scheduled start time
        const scheduledStartTime = new Date(
            formattedDate.getFullYear(),
            formattedDate.getMonth(),
            formattedDate.getDate(),
            formattedTime.getHours(),
            formattedTime.getMinutes(),
            0
        );

        // Validate scheduled time is in the future
        const now = new Date();
        if (scheduledStartTime <= now) {
            return {
                isValid: false,
                error: "Scheduled time must be in the future"
            };
        }

        return {
            isValid: true,
            formattedDate,
            formattedTime,
            scheduledStartTime
        };
    }
}

// Create singleton instance
const streamScheduler = new StreamScheduler();

// Export both the class and the instance
module.exports = streamScheduler;
module.exports.StreamScheduler = StreamScheduler;
module.exports.validateAndParseSchedule = StreamScheduler.validateAndParseSchedule;

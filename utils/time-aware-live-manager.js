/**
 * Time-Aware Live Stream Manager
 * Handles time-synchronized live streaming for recorded videos using RTMP push + live packager approach
 */

const Stream = require('../Models/stream/stream.model');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const config = require('../config');
const LiveHLSPackager = require('./live-hls-packager');

class TimeAwareLiveManager {
    constructor() {
        this.activeStreams = new Map(); // Track active live streams with FFmpeg processes
        this.ffmpegProcesses = new Map(); // Track FFmpeg processes
        this.cleanupInterval = null;
        this.startCleanupScheduler();
    }

    /**
     * Start a time-aware live stream using RTMP push approach
     * @param {String} streamId - Stream ID
     * @param {Number} duration - Stream duration in seconds
     * @param {Date} liveStartTime - When the live stream starts (UTC)
     * @returns {Object} - Stream start result
     */
    async startLiveStream(streamId, duration, liveStartTime = null) {
        try {
            const now = new Date();
            const actualLiveStartTime = liveStartTime || now;
            const liveEndTime = new Date(actualLiveStartTime.getTime() + (duration * 1000));

            console.log(`🎥 Starting RTMP-based time-aware live stream: ${streamId}`);
            console.log(`📅 Live Start Time: ${actualLiveStartTime.toISOString()}`);
            console.log(`📅 Live End Time: ${liveEndTime.toISOString()}`);

            // Get stream details
            const stream = await Stream.findById(streamId);
            if (!stream) {
                throw new Error(`Stream ${streamId} not found`);
            }

            if (stream.processingStatus !== 'ready') {
                throw new Error(`Stream ${streamId} is not ready for live streaming. Status: ${stream.processingStatus}`);
            }

            // Calculate delay until live start time
            const delayMs = actualLiveStartTime.getTime() - now.getTime();

            if (delayMs > 0) {
                console.log(`⏰ Stream will start in ${Math.floor(delayMs / 1000)} seconds`);

                // Schedule the RTMP push to start at the exact time
                setTimeout(() => {
                    this.startRTMPPush(streamId, stream, actualLiveStartTime, liveEndTime, duration);
                }, delayMs);
            } else {
                // Start immediately
                await this.startRTMPPush(streamId, stream, actualLiveStartTime, liveEndTime, duration);
            }

            // Update stream with time-aware live information
            await Stream.findByIdAndUpdate(streamId, {
                streamStatus: 'live',
                isLive: true,
                liveStartTime: actualLiveStartTime,
                liveEndTime: liveEndTime,
                actualStartTime: actualLiveStartTime
            });

            // Track the active stream
            this.activeStreams.set(streamId, {
                streamId,
                liveStartTime: actualLiveStartTime,
                liveEndTime: liveEndTime,
                duration,
                startedAt: now,
                stream: stream
            });

            return {
                success: true,
                streamId,
                liveStartTime: actualLiveStartTime,
                liveEndTime: liveEndTime,
                duration,
                message: 'RTMP-based live stream scheduled successfully'
            };

        } catch (error) {
            console.error(`❌ Error starting RTMP live stream ${streamId}:`, error);
            return {
                success: false,
                error: error.message
            };
        }
    }

    /**
     * Start RTMP push using FFmpeg with real-time pacing
     * @param {String} streamId - Stream ID
     * @param {Object} stream - Stream object
     * @param {Date} liveStartTime - Live start time
     * @param {Date} liveEndTime - Live end time
     * @param {Number} duration - Duration in seconds
     */
    async startRTMPPush(streamId, stream, liveStartTime, liveEndTime, duration) {
        try {
            console.log(`🚀 Starting RTMP push for stream: ${streamId}`);

            // Construct input path (from S3 or local storage)
            const inputPath = this.getVideoInputPath(stream);

            // Construct RTMP output URL
            const rtmpUrl = `rtmp://${config.mediaServer.host}:${config.mediaServer.rtmp.port}/live/${stream.streamKey}`;

            console.log(`📹 Input: ${inputPath}`);
            console.log(`📡 RTMP Output: ${rtmpUrl}`);

            // FFmpeg command for real-time streaming with live edge behavior
            const ffmpegArgs = [
                '-re',                          // Read input at native frame rate (real-time)
                '-stream_loop', '0',            // Don't loop (play once)
                '-i', inputPath,                // Input file

                // Video encoding settings
                '-c:v', 'libx264',              // H.264 video codec
                '-preset', 'veryfast',          // Fast encoding preset
                '-tune', 'zerolatency',         // Low latency tuning
                '-g', '60',                     // Keyframe interval (2 seconds at 30fps)
                '-keyint_min', '60',            // Minimum keyframe interval
                '-sc_threshold', '0',           // Disable scene change detection

                // Audio encoding settings
                '-c:a', 'aac',                  // AAC audio codec
                '-ar', '48000',                 // 48kHz sample rate
                '-ac', '2',                     // Stereo audio
                '-b:a', '128k',                 // 128kbps audio bitrate

                // Output format and settings
                '-f', 'flv',                    // FLV format for RTMP
                '-flvflags', 'no_duration_filesize', // Live streaming flags

                // RTMP specific settings
                '-rtmp_live', 'live',           // Live streaming mode
                '-rtmp_buffer', '1000',         // 1 second buffer

                rtmpUrl                         // Output RTMP URL
            ];

            console.log(`� FFmpeg command: ffmpeg ${ffmpegArgs.join(' ')}`);

            // Start FFmpeg process
            const ffmpegProcess = spawn('ffmpeg', ffmpegArgs, {
                stdio: ['pipe', 'pipe', 'pipe']
            });

            // Store process reference
            this.ffmpegProcesses.set(streamId, ffmpegProcess);

            // Handle FFmpeg output
            ffmpegProcess.stdout.on('data', (data) => {
                console.log(`📺 FFmpeg stdout [${streamId}]: ${data.toString().trim()}`);
            });

            ffmpegProcess.stderr.on('data', (data) => {
                const output = data.toString().trim();
                if (output.includes('frame=') || output.includes('time=')) {
                    // Progress information
                    console.log(`⏱️ FFmpeg progress [${streamId}]: ${output.split('\n').pop()}`);
                } else if (!output.includes('deprecated')) {
                    console.log(`🔧 FFmpeg stderr [${streamId}]: ${output}`);
                }
            });

            ffmpegProcess.on('close', (code) => {
                console.log(`🏁 FFmpeg process ended [${streamId}] with code: ${code}`);
                this.handleStreamEnd(streamId, code === 0 ? 'completed' : 'error');
            });

            ffmpegProcess.on('error', (error) => {
                console.error(`❌ FFmpeg process error [${streamId}]:`, error);
                this.handleStreamEnd(streamId, 'error');
            });

            // Schedule automatic termination at liveEndTime
            const endDelay = liveEndTime.getTime() - Date.now();
            if (endDelay > 0) {
                setTimeout(() => {
                    console.log(`⏰ Auto-ending stream ${streamId} at scheduled time`);
                    this.endLiveStream(streamId);
                }, endDelay);
            }

            // Start HLS packaging for live edge behavior
            const hlsResult = await LiveHLSPackager.startHLSPackaging(stream.streamKey, streamId);
            if (hlsResult.success) {
                console.log(`📦 HLS packaging started: ${hlsResult.playlistUrl}`);

                // Start playlist updates for live edge
                LiveHLSPackager.startPlaylistUpdates(stream.streamKey);
            } else {
                console.error(`❌ Failed to start HLS packaging: ${hlsResult.error}`);
            }

            console.log(`✅ RTMP push started for stream: ${streamId}`);

        } catch (error) {
            console.error(`❌ Error starting RTMP push for ${streamId}:`, error);
            this.handleStreamEnd(streamId, 'error');
        }
    }

    /**
     * Get video input path (S3 URL or local path)
     * @param {Object} stream - Stream object
     * @returns {String} - Input path for FFmpeg
     */
    getVideoInputPath(stream) {
        // Check if we have S3 configuration and the video is uploaded to S3
        const s3Config = config.aws?.s3;

        if (s3Config && s3Config.uploadEnabled && s3Config.bucketName) {
            // Use S3 URL
            const s3Url = `https://${s3Config.bucketName}.s3.${s3Config.region}.amazonaws.com/recorded/${stream.streamKey}/video.mp4`;
            console.log(`📦 Using S3 input: ${s3Url}`);
            return s3Url;
        } else {
            // Use local file path
            const localPath = path.join(config.mediaServer.http.mediaroot, 'recorded', stream.streamKey, 'video.mp4');
            console.log(`💾 Using local input: ${localPath}`);
            return localPath;
        }
    }

    /**
     * Handle stream end (completion or error)
     * @param {String} streamId - Stream ID
     * @param {String} reason - End reason ('completed', 'error', 'manual')
     */
    async handleStreamEnd(streamId, reason = 'completed') {
        try {
            console.log(`🔚 Handling stream end: ${streamId} (${reason})`);

            // Clean up FFmpeg process
            const ffmpegProcess = this.ffmpegProcesses.get(streamId);
            if (ffmpegProcess && !ffmpegProcess.killed) {
                console.log(`🛑 Terminating FFmpeg process for ${streamId}`);
                ffmpegProcess.kill('SIGTERM');

                // Force kill after 5 seconds if still running
                setTimeout(() => {
                    if (!ffmpegProcess.killed) {
                        console.log(`💀 Force killing FFmpeg process for ${streamId}`);
                        ffmpegProcess.kill('SIGKILL');
                    }
                }, 5000);
            }
            this.ffmpegProcesses.delete(streamId);

            // Stop HLS packaging
            const streamData = this.activeStreams.get(streamId);
            if (streamData && streamData.stream) {
                LiveHLSPackager.stopPlaylistUpdates(streamData.stream.streamKey);
                await LiveHLSPackager.stopHLSPackaging(streamData.stream.streamKey);
                console.log(`📦 HLS packaging stopped for stream: ${streamId}`);
            }

            // Update stream status
            await Stream.findByIdAndUpdate(streamId, {
                streamStatus: 'ended',
                isLive: false,
                streamEndTime: new Date(),
                isDeleted: true,
                deletedAt: new Date()
            });

            // Remove from active streams
            this.activeStreams.delete(streamId);

            console.log(`✅ Stream ${streamId} ended and cleaned up (${reason})`);

        } catch (error) {
            console.error(`❌ Error handling stream end for ${streamId}:`, error);
        }
    }

    /**
     * End a live stream and remove from active streams
     * @param {String} streamId - Stream ID
     */
    async endLiveStream(streamId) {
        await this.handleStreamEnd(streamId, 'manual');
    }

    /**
     * Calculate current playback position for a viewer joining now (using live edge)
     * @param {String} streamId - Stream ID
     * @returns {Object} - Current position information
     */
    async getCurrentPosition(streamId) {
        try {
            const stream = await Stream.findById(streamId);
            if (!stream || !stream.isLive || !stream.liveStartTime) {
                return {
                    isLive: false,
                    error: 'Stream is not currently live'
                };
            }

            const now = new Date();

            // Check if stream has ended
            if (stream.liveEndTime && now >= stream.liveEndTime) {
                await this.endLiveStream(streamId);
                return {
                    isLive: false,
                    hasEnded: true,
                    error: 'Stream has ended'
                };
            }

            // Get live edge position from HLS packager
            const liveEdgeInfo = LiveHLSPackager.getLiveEdgePosition(stream.streamKey);

            if (!liveEdgeInfo.isLive) {
                // Fallback to time-based calculation
                const elapsedMs = now.getTime() - stream.liveStartTime.getTime();
                const elapsedSeconds = Math.floor(elapsedMs / 1000);
                const remainingSeconds = stream.duration ? Math.max(0, stream.duration - elapsedSeconds) : null;
                const progressPercentage = stream.duration ? Math.min(100, (elapsedSeconds / stream.duration) * 100) : 0;

                return {
                    isLive: true,
                    currentPosition: Math.max(0, elapsedSeconds),
                    elapsedSeconds: Math.max(0, elapsedSeconds),
                    remainingSeconds,
                    totalDuration: stream.duration,
                    progressPercentage,
                    liveStartTime: stream.liveStartTime,
                    liveEndTime: stream.liveEndTime,
                    seekPosition: Math.max(0, elapsedSeconds),
                    liveEdge: false
                };
            }

            // Use HLS live edge position (recommended for late joiners)
            const elapsedSeconds = liveEdgeInfo.elapsedSeconds;
            const remainingSeconds = stream.duration ? Math.max(0, stream.duration - elapsedSeconds) : null;
            const progressPercentage = stream.duration ? Math.min(100, (elapsedSeconds / stream.duration) * 100) : 0;

            return {
                isLive: true,
                currentPosition: liveEdgeInfo.currentPosition, // Live edge position
                elapsedSeconds: elapsedSeconds,
                remainingSeconds,
                totalDuration: stream.duration,
                progressPercentage,
                liveStartTime: stream.liveStartTime,
                liveEndTime: stream.liveEndTime,
                seekPosition: liveEdgeInfo.currentPosition, // For HLS seeking to live edge
                liveEdge: true,
                segmentInfo: {
                    currentSegment: liveEdgeInfo.currentSegment,
                    liveEdgeSegment: liveEdgeInfo.liveEdgeSegment,
                    segmentDuration: liveEdgeInfo.segmentDuration
                }
            };

        } catch (error) {
            console.error(`❌ Error calculating current position for stream ${streamId}:`, error);
            return {
                isLive: false,
                error: error.message
            };
        }
    }

    /**
     * Get all currently live streams with time information
     * @returns {Array} - Array of live stream information
     */
    async getLiveStreamsWithTimeInfo() {
        try {
            const now = new Date();
            
            // Find all streams marked as live
            const liveStreams = await Stream.find({
                isLive: true,
                streamStatus: 'live',
                isDeleted: { $ne: true }
            }).populate([
                {
                    path: 'user',
                    select: 'username email profilePicture isStreamCreator'
                },
                {
                    path: 'caption',
                    select: 'name isActive'
                }
            ]);

            const activeStreams = [];

            for (const stream of liveStreams) {
                // Check if stream has ended
                if (stream.liveEndTime && now >= stream.liveEndTime) {
                    await this.endLiveStream(stream._id);
                    continue;
                }

                // Calculate current position
                const positionInfo = await this.getCurrentPosition(stream._id);
                
                if (positionInfo.isLive) {
                    const streamObj = stream.toObject();
                    streamObj.liveInfo = positionInfo;
                    streamObj.streamType = stream.isRecorded ? 'recorded_live' : 'live';
                    streamObj.isAvailableForPlayback = true;
                    activeStreams.push(streamObj);
                }
            }

            return activeStreams;

        } catch (error) {
            console.error('❌ Error getting live streams with time info:', error);
            return [];
        }
    }

    /**
     * Start cleanup scheduler to remove expired streams
     */
    startCleanupScheduler() {
        // Run cleanup every 30 seconds
        this.cleanupInterval = setInterval(() => {
            this.cleanupExpiredStreams();
        }, 30000);

        console.log('🧹 Time-aware live stream cleanup scheduler started');
    }

    /**
     * Clean up expired streams
     */
    async cleanupExpiredStreams() {
        try {
            const now = new Date();
            
            // Find streams that should have ended
            const expiredStreams = await Stream.find({
                isLive: true,
                liveEndTime: { $lte: now },
                isDeleted: { $ne: true }
            });

            for (const stream of expiredStreams) {
                console.log(`🧹 Cleaning up expired stream: ${stream._id}`);
                await this.endLiveStream(stream._id);
            }

            if (expiredStreams.length > 0) {
                console.log(`🧹 Cleaned up ${expiredStreams.length} expired streams`);
            }

        } catch (error) {
            console.error('❌ Error during cleanup:', error);
        }
    }

    /**
     * Stop the cleanup scheduler
     */
    stopCleanupScheduler() {
        if (this.cleanupInterval) {
            clearInterval(this.cleanupInterval);
            this.cleanupInterval = null;
            console.log('🛑 Time-aware live stream cleanup scheduler stopped');
        }
    }

    /**
     * Get active streams count
     * @returns {Number} - Number of active streams
     */
    getActiveStreamsCount() {
        return this.activeStreams.size;
    }

    /**
     * Check if a stream is currently live
     * @param {String} streamId - Stream ID
     * @returns {Boolean} - Whether the stream is live
     */
    isStreamLive(streamId) {
        return this.activeStreams.has(streamId);
    }
}

// Create singleton instance
const timeAwareLiveManager = new TimeAwareLiveManager();

module.exports = timeAwareLiveManager;
module.exports.TimeAwareLiveManager = TimeAwareLiveManager;

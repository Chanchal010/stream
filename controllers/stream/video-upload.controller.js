/**
 * Video Upload Controller
 * Handles recorded video uploads and processing for streaming
 */

const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const Stream = require("../../Models/stream/stream.model");
const User = require("../../Models/auth/user/user.model");
const Category = require("../../Models/category/category.model");
const config = require("../../config");
const { uploadToS3 } = require("../../utils/s3-uploader");
const crypto = require("crypto");

// Import refactored modules
const StreamKeyGenerator = require("../../utils/stream-key-generator");
const VideoProcessor = require("../../utils/video-processor");
const StreamScheduler = require("../../utils/stream-scheduler");
const TimeAwareLiveManager = require("../../utils/time-aware-live-manager");
const PlaybackUrlGenerator = require("../../utils/playback-url-generator");
const ErrorHandler = require("../../utils/error-handler");
const ProcessingQueue = require("../../utils/processing-queue");

/**
 * Generate a unique stream key for recorded videos
 * @param {String} userId - User ID
 * @returns {String} - Unique stream key
 */
function generateRecordedStreamKey(userId) {
    return StreamKeyGenerator.generateRecordedStreamKey(userId);
}

/**
 * Create a new recorded video stream
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with stream details
 */
// const createRecordedStream = async (req, res) => {
//     try {
//         const { title, categoryIds } = req.body;
//         const user = req.user;

//         // Validate required fields
//         if (!title) {
//             return res.status(400).json({
//                 status: 400,
//                 message: "Title is required"
//             });
//         }

//         if (!categoryIds || !Array.isArray(categoryIds) || categoryIds.length === 0) {
//             return res.status(400).json({
//                 status: 400,
//                 message: "At least one category is required"
//             });
//         }

//         // Validate categories
//         const categories = await Category.find({ _id: { $in: categoryIds } });
//         if (categories.length !== categoryIds.length) {
//             return res.status(400).json({
//                 status: 400,
//                 message: "One or more categories not found"
//             });
//         }

//         // Generate a unique stream key for the recorded video
//         const streamKey = generateRecordedStreamKey(user._id.toString());

//         // Set current date and time
//         const now = new Date();

//         // Construct the streaming URLs
//         const httpPort = config.mediaServer.http.port;
//         const mediaServerHost = config.mediaServer.host;

//         // Generate S3-based playback URLs for recorded videos
//         const playbackUrls = generateRecordedVideoPlaybackUrls(streamKey);

//         // Create a new stream entry for the recorded video
//         const stream = new Stream({
//             user: user._id,
//             title,
//             caption: categoryIds,
//             date: now,
//             time: now,
//             streamKey,
//             streamStatus: 'scheduled',
//             playbackUrls,
//             isRecorded: true,
//             processingStatus: 'pending'
//         });

//         await stream.save();

//         return res.status(201).json({
//             status: 201,
//             success: true,
//             message: "Recorded stream created successfully",
//             data: {
//                 stream: {
//                     _id: stream._id,
//                     title: stream.title,
//                     streamKey: stream.streamKey,
//                     isRecorded: stream.isRecorded,
//                     processingStatus: stream.processingStatus
//                 }
//             }
//         });
//     } catch (error) {
//         console.error("Error creating recorded stream:", error);
//         return res.status(500).json({
//             status: 500,
//             message: "Failed to create recorded stream",
//             error: error.message
//         });
//     }
// };

const createRecordedStream = async (req, res) => {
    try {
        const { title, categoryIds, date, time, streamImage } = req.body;
        const user = req.user;

        // Validate required fields
        if (!title || !categoryIds || !date || !time) {
            return res.status(400).json({
                status: 400,
                message: "Title, categories, date, and time are required"
            });
        }

        if (!Array.isArray(categoryIds) || categoryIds.length === 0) {
            return res.status(400).json({
                status: 400,
                message: "At least one category is required"
            });
        }

        // Validate categories exist
        const categories = await Category.find({ _id: { $in: categoryIds } });
        if (categories.length !== categoryIds.length) {
            return res.status(400).json({
                status: 400,
                message: "One or more categories not found"
            });
        }

        // Use StreamScheduler for date/time validation
        const scheduleValidation = StreamScheduler.validateAndParseSchedule(date, time);
        if (!scheduleValidation.isValid) {
            return res.status(400).json({
                status: 400,
                message: scheduleValidation.error
            });
        }

        const { formattedDate, formattedTime, scheduledStartTime } = scheduleValidation;

        // Generate unique stream key
        const streamKey = generateRecordedStreamKey(user._id.toString());

        // Generate playback URLs
        const playbackUrls = generateRecordedVideoPlaybackUrls(streamKey);

        // Create stream entry with enhanced scheduling
        const stream = new Stream({
            user: user._id,
            title,
            caption: categoryIds,
            date: formattedDate,
            time: formattedTime,
            scheduledStartTime,
            streamImage: streamImage || null,
            streamKey,
            streamStatus: 'scheduled',
            playbackUrls,
            isRecorded: true,
            processingStatus: 'pending'
        });

        await stream.save();

        return res.status(201).json({
            status: 201,
            success: true,
            message: "Recorded stream scheduled successfully",
            data: {
                stream: {
                    _id: stream._id,
                    title: stream.title,
                    streamKey: stream.streamKey,
                    scheduledStartTime: stream.scheduledStartTime,
                    streamImage: stream.streamImage,
                    isRecorded: stream.isRecorded,
                    processingStatus: stream.processingStatus,
                    date, time, streamImage
                }
            }
        });
    } catch (error) {
        console.error("Error creating scheduled recorded stream:", error);

        // Use ErrorHandler for structured error logging
        ErrorHandler.logError('STREAM_CREATION_ERROR', {
            userId: req.user?._id,
            error: error.message,
            stack: error.stack,
            requestBody: req.body
        });

        return res.status(500).json({
            status: 500,
            message: "Failed to create scheduled recorded stream",
            error: error.message
        });
    }
};



/**
 * Process video with duration detection and scheduling
 */
/**
 * Process video with duration detection and scheduling (FIXED)
 */


// async function uploadToS3AfterTranscoding(streamKey, outputDir) {
//     return new Promise(async (resolve, reject) => {
//         try {
//             // Use your existing S3 upload utility
//             const S3Uploader = require('../../service/s3-service');
            
//             // Upload all files in the output directory
//             const uploadPromises = [];
            
//             // Upload master playlist
//             const masterPlaylist = path.join(outputDir, 'master.m3u8');
//             if (fs.existsSync(masterPlaylist)) {
//                 uploadPromises.push(
//                     S3Uploader.uploadFile(masterPlaylist, `recorded/${streamKey}/master.m3u8`)
//                 );
//             }

//             // Upload main index
//             const indexPlaylist = path.join(outputDir, 'index.m3u8');
//             if (fs.existsSync(indexPlaylist)) {
//                 uploadPromises.push(
//                     S3Uploader.uploadFile(indexPlaylist, `recorded/${streamKey}/index.m3u8`)
//                 );
//             }

//             // Upload quality variants
//             const qualities = ['720p', '480p', '360p'];
//             for (const quality of qualities) {
//                 const qualityDir = path.join(outputDir, quality);
//                 if (fs.existsSync(qualityDir)) {
//                     const files = fs.readdirSync(qualityDir);
//                     for (const file of files) {
//                         const filePath = path.join(qualityDir, file);
//                         uploadPromises.push(
//                             S3Uploader.uploadFile(filePath, `recorded/${streamKey}/${quality}/${file}`)
//                         );
//                     }
//                 }
//             }

//             await Promise.all(uploadPromises);
//             console.log(`✅ S3 upload completed for stream: ${streamKey}`);
//             resolve();
//         } catch (error) {
//             console.error(`❌ S3 upload failed for stream ${streamKey}:`, error);
//             reject(error);
//         }
//     });
// }

/**
 * Upload transcoded files to S3 (FIXED)
 */
async function uploadToS3AfterTranscoding(streamKey, outputDir) {
    return new Promise(async (resolve, reject) => {
        try {
            // FIXED: Use the correct path to your existing S3 service
            const s3Service = require('../../service/s3');
            
            console.log(`Starting S3 upload for stream: ${streamKey}`);
            
            // Upload all files in the output directory recursively
            const uploadDirectory = async (dirPath, s3Prefix) => {
                const files = fs.readdirSync(dirPath);
                const uploadPromises = [];
                
                for (const file of files) {
                    const filePath = path.join(dirPath, file);
                    const stats = fs.statSync(filePath);
                    
                    if (stats.isDirectory()) {
                        // Recursively upload subdirectories
                        await uploadDirectory(filePath, `${s3Prefix}/${file}`);
                    } else {
                        // Upload file
                        const s3Key = `${s3Prefix}/${file}`;
                        uploadPromises.push(
                            // s3Service.uploadFile(filePath, s3Key)
                            uploadToS3(filePath, s3Key)
                        );
                    }
                }
                
                if (uploadPromises.length > 0) {
                    await Promise.all(uploadPromises);
                }
            };

            // Start uploading from the root output directory
            await uploadDirectory(outputDir, `recorded/${streamKey}`);
            
            console.log(`✅ S3 upload completed for stream: ${streamKey}`);
            resolve();
        } catch (error) {
            console.error(`❌ S3 upload failed for stream ${streamKey}:`, error);
            // Don't reject - continue even if S3 upload fails
            console.log(`⚠️ Continuing without S3 upload for stream: ${streamKey}`);
            resolve();
        }
    });
}

/**
 * Process video with duration detection and scheduling (COMPLETELY FIXED)
 */
async function processVideoWithScheduling(streamId, videoPath, streamKey) {
    return new Promise(async (resolve, reject) => {
        try {
            console.log(`Starting enhanced video processing for stream: ${streamKey}`);

            // Get video duration using FFprobe
            const duration = await getVideoDurationFFprobe(videoPath);
            
            if (!duration || duration <= 0) {
                throw new Error("Could not determine video duration or video is empty");
            }

            console.log(`Video duration detected: ${duration} seconds (${Math.floor(duration / 60)}:${Math.floor(duration % 60).toString().padStart(2, '0')})`);

            // Update stream with duration and calculate end time
            const stream = await Stream.findById(streamId);
            if (!stream) {
                throw new Error("Stream not found during processing");
            }

            const streamEndTime = new Date(stream.scheduledStartTime.getTime() + (duration * 1000));

            await Stream.findByIdAndUpdate(streamId, {
                duration: duration,
                streamEndTime: streamEndTime,
                processingStatus: 'transcoding'
            });

            // Create output directory
            const mediaRoot = config.mediaServer.http.mediaroot;
            const outputDir = path.join(mediaRoot, 'recorded', streamKey);
            
            if (!fs.existsSync(outputDir)) {
                fs.mkdirSync(outputDir, { recursive: true });
            }

            // Process video with FFmpeg
            await processVideoWithFFmpeg(videoPath, outputDir, streamKey);

            // Update stream to ready status
            const s3PlaybackUrls = generateRecordedVideoPlaybackUrls(streamKey);
            await Stream.findByIdAndUpdate(streamId, {
                processingStatus: 'ready',
                playbackUrls: s3PlaybackUrls
            });

            // Upload to S3 (with error handling)
            try {
                if (config.aws && config.aws.s3 && config.aws.s3.uploadEnabled) {
                    console.log(`Uploading to S3 for stream: ${streamKey}`);
                    await uploadToS3AfterTranscoding(streamKey, outputDir);
                }
            } catch (s3Error) {
                console.error(`S3 upload error (continuing anyway):`, s3Error);
            }

            console.log(`✅ Video processing completed for stream: ${streamKey}. Ready for scheduled broadcast.`);

            // Schedule the stream to go live at the scheduled time
            scheduleStreamActivation(streamId, stream.scheduledStartTime, duration);

            resolve({ duration, streamEndTime });
        } catch (error) {
            console.error(`Error processing video for stream ${streamId}:`, error);
            await Stream.findByIdAndUpdate(streamId, { 
                processingStatus: 'failed',
                streamStatus: 'cancelled' 
            });
            reject(error);
        }
    });
}


/**
 * Process video using FFmpeg (using your existing transcoding logic)
 */
async function processVideoWithFFmpeg(inputPath, outputDir, streamKey) {
    return new Promise((resolve, reject) => {
        const ffmpegPath = config.mediaServer.trans.ffmpeg;
        
        // Generate HLS segments with multiple quality levels
        const masterPlaylist = path.join(outputDir, 'master.m3u8');
        const indexPlaylist = path.join(outputDir, 'index.m3u8');

        // Create quality variants directories
        const qualities = [
            { name: '720p', height: 720, bitrate: '2500k' },
            { name: '480p', height: 480, bitrate: '1500k' },
            { name: '360p', height: 360, bitrate: '800k' }
        ];

        const promises = qualities.map(quality => {
            return new Promise((resolveQuality, rejectQuality) => {
                const qualityDir = path.join(outputDir, quality.name);
                if (!fs.existsSync(qualityDir)) {
                    fs.mkdirSync(qualityDir, { recursive: true });
                }

                const outputPlaylist = path.join(qualityDir, 'index.m3u8');
                
                const ffmpegArgs = [
                    '-i', inputPath,
                    '-c:v', 'libx264',
                    '-c:a', 'aac',
                    '-vf', `scale=-2:${quality.height}`,
                    '-b:v', quality.bitrate,
                    '-b:a', '128k',
                    '-hls_time', '6',
                    '-hls_playlist_type', 'vod',
                    '-hls_segment_filename', path.join(qualityDir, 'segment_%03d.ts'),
                    '-f', 'hls',
                    outputPlaylist
                ];

                console.log(`Starting ${quality.name} transcoding for ${streamKey}`);
                
                const ffmpeg = spawn(ffmpegPath, ffmpegArgs);

                ffmpeg.stdout.on('data', (data) => {
                    console.log(`FFmpeg ${quality.name} stdout: ${data}`);
                });

                ffmpeg.stderr.on('data', (data) => {
                    console.log(`FFmpeg ${quality.name} stderr: ${data}`);
                });

                ffmpeg.on('close', (code) => {
                    if (code === 0) {
                        console.log(`✅ ${quality.name} transcoding completed for ${streamKey}`);
                        resolveQuality();
                    } else {
                        console.error(`❌ ${quality.name} transcoding failed with code ${code}`);
                        rejectQuality(new Error(`FFmpeg failed for ${quality.name} with code ${code}`));
                    }
                });

                ffmpeg.on('error', (error) => {
                    console.error(`❌ FFmpeg spawn error for ${quality.name}:`, error);
                    rejectQuality(error);
                });
            });
        });

        // Wait for all quality transcoding to complete
        Promise.all(promises)
            .then(() => {
                // Create master playlist
                createMasterPlaylist(outputDir, qualities);
                // Create main index playlist (highest quality)
                fs.copyFileSync(path.join(outputDir, '720p', 'index.m3u8'), indexPlaylist);
                console.log(`✅ All transcoding completed for ${streamKey}`);
                resolve();
            })
            .catch(reject);
    });
}

/**
 * Create master playlist for adaptive streaming
 */
function createMasterPlaylist(outputDir, qualities) {
    const masterPlaylistPath = path.join(outputDir, 'master.m3u8');
    
    let masterContent = '#EXTM3U\n#EXT-X-VERSION:3\n\n';
    
    qualities.forEach(quality => {
        const bandwidth = parseInt(quality.bitrate.replace('k', '')) * 1000;
        masterContent += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${Math.floor(quality.height * 16/9)}x${quality.height}\n`;
        masterContent += `${quality.name}/index.m3u8\n\n`;
    });

    fs.writeFileSync(masterPlaylistPath, masterContent);
    console.log(`✅ Master playlist created`);
}

/**
 * Upload transcoded files to S3
 */



/**
 * Get video duration using FFprobe (FIXED)
 */
async function getVideoDurationFFprobe(videoPath) {
    return new Promise((resolve, reject) => {
        // Use the same ffmpeg path from your config but replace with ffprobe
        let ffprobePath;
        if (config.mediaServer && config.mediaServer.trans && config.mediaServer.trans.ffmpeg) {
            ffprobePath = config.mediaServer.trans.ffmpeg.replace('ffmpeg', 'ffprobe');
        } else {
            ffprobePath = 'ffprobe'; // fallback to system ffprobe
        }
        
        const ffprobe = spawn(ffprobePath, [
            '-v', 'quiet',
            '-print_format', 'json',
            '-show_format',
            '-show_streams',
            videoPath
        ]);

        let stdout = '';
        let stderr = '';

        ffprobe.stdout.on('data', (data) => {
            stdout += data.toString();
        });

        ffprobe.stderr.on('data', (data) => {
            stderr += data.toString();
        });

        ffprobe.on('close', (code) => {
            if (code !== 0) {
                console.error(`FFprobe stderr: ${stderr}`);
                reject(new Error(`FFprobe failed with code ${code}: ${stderr}`));
                return;
            }

            try {
                const result = JSON.parse(stdout);
                let duration = null;

                // Try to get duration from format first
                if (result.format && result.format.duration) {
                    duration = parseFloat(result.format.duration);
                }

                // If not available, try from video stream
                if (!duration && result.streams) {
                    const videoStream = result.streams.find(stream => stream.codec_type === 'video');
                    if (videoStream && videoStream.duration) {
                        duration = parseFloat(videoStream.duration);
                    }
                }

                if (duration && duration > 0) {
                    resolve(Math.floor(duration));
                } else {
                    reject(new Error("Could not determine video duration"));
                }
            } catch (parseError) {
                reject(new Error(`Failed to parse FFprobe output: ${parseError.message}`));
            }
        });

        ffprobe.on('error', (error) => {
            reject(new Error(`FFprobe spawn error: ${error.message}`));
        });
    });
}

/**
 * Schedule stream activation at the specified time
 */
function scheduleStreamActivation(streamId, scheduledStartTime, duration) {
    const now = new Date();
    const delay = scheduledStartTime.getTime() - now.getTime();

    if (delay <= 0) {
        console.log(`Stream ${streamId} scheduled time has passed, activating immediately`);
        activateScheduledStream(streamId, duration);
        return;
    }

    console.log(`Stream ${streamId} scheduled to go live in ${Math.floor(delay / 1000)} seconds`);

    setTimeout(() => {
        activateScheduledStream(streamId, duration);
    }, delay);
}

/**
 * Activate a scheduled stream (simulate going live) - Enhanced with time-aware streaming
 */
async function activateScheduledStream(streamId, duration) {
    try {
        console.log(`✅ Activating scheduled stream with time-aware features: ${streamId}`);

        const stream = await Stream.findById(streamId);
        if (!stream || stream.processingStatus !== 'ready') {
            console.error(`Stream ${streamId} not ready for activation`);
            return;
        }

        // Use TimeAwareLiveManager for enhanced live streaming
        const result = await TimeAwareLiveManager.startLiveStream(streamId, duration);

        if (result.success) {
            console.log(`🎥 Time-aware live stream ${streamId} started successfully!`);
            console.log(`📅 Live Start: ${result.liveStartTime.toISOString()}`);
            console.log(`📅 Live End: ${result.liveEndTime.toISOString()}`);
        } else {
            console.error(`❌ Failed to start time-aware live stream ${streamId}:`, result.error);
        }

    } catch (error) {
        console.error(`Error activating scheduled stream ${streamId}:`, error);
    }
}

/**
 * End a scheduled stream and mark as deleted - Enhanced with time-aware streaming
 */
async function endScheduledStream(streamId) {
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
 * Upload video file for a recorded stream
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with upload status
 */
// const uploadVideoFile = async (req, res) => {
//     try {
//         const { streamId } = req.params;
//         const videoFile = req.file;

//         if (!videoFile) {
//             return res.status(400).json({
//                 status: 400,
//                 message: "Video file is required"
//             });
//         }

//         // Validate streamId
//         if (!mongoose.Types.ObjectId.isValid(streamId)) {
//             // Clean up the uploaded file
//             fs.unlinkSync(videoFile.path);

//             return res.status(400).json({
//                 status: 400,
//                 message: "Invalid stream ID format"
//             });
//         }

//         // Find the stream
//         const stream = await Stream.findById(streamId);
//         if (!stream) {
//             // Clean up the uploaded file
//             fs.unlinkSync(videoFile.path);

//             return res.status(404).json({
//                 status: 404,
//                 message: "Stream not found"
//             });
//         }

//         // Verify this is a recorded stream
//         if (!stream.isRecorded) {
//             // Clean up the uploaded file
//             fs.unlinkSync(videoFile.path);

//             return res.status(400).json({
//                 status: 400,
//                 message: "This stream is not configured for recorded video"
//             });
//         }

//         // Verify the user owns this stream
//         if (stream.user.toString() !== req.user._id.toString()) {
//             // Clean up the uploaded file
//             fs.unlinkSync(videoFile.path);

//             return res.status(403).json({
//                 status: 403,
//                 message: "You do not have permission to upload to this stream"
//             });
//         }

//         // Update the stream with the video file path
//         stream.videoFile = videoFile.path;
//         stream.processingStatus = 'processing';
//         await stream.save();

//         // Start processing the video asynchronously
//         processVideo(stream._id, videoFile.path, stream.streamKey)
//             .then(() => {
//                 console.log(`Video processing completed for stream: ${streamId}`);
//             })
//             .catch(error => {
//                 console.error(`Video processing failed for stream: ${streamId}`, error);
//                 // Update stream status to failed
//                 Stream.findByIdAndUpdate(streamId, { processingStatus: 'failed' }).exec();
//             });

//         return res.status(200).json({
//             status: 200,
//             success: true,
//             message: "Video upload successful, processing started",
//             data: {
//                 streamId: stream._id,
//                 processingStatus: 'processing'
//             }
//         });
//     } catch (error) {
//         console.error("Error uploading video file:", error);

//         // Clean up the uploaded file if it exists
//         if (req.file && req.file.path && fs.existsSync(req.file.path)) {
//             fs.unlinkSync(req.file.path);
//         }

//         return res.status(500).json({
//             status: 500,
//             message: "Failed to upload video file",
//             error: error.message
//         });
//     }
// };
const uploadVideoFile = async (req, res) => {
    let uploadedFilePath = null;

    try {
        if (!req.file) {
            return res.status(400).json({
                status: 400,
                message: "No video file provided"
            });
        }

        const { streamId } = req.params;
        if (!streamId) {
            return res.status(400).json({
                status: 400,
                message: "Stream ID is required"
            });
        }

        // Validate stream ID format
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }

        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }

        // Verify user authorization
        if (stream.user.toString() !== req.user._id.toString()) {
            return res.status(403).json({
                status: 403,
                message: "Not authorized to upload to this stream"
            });
        }

        // Verify this is a recorded stream
        if (!stream.isRecorded) {
            return res.status(400).json({
                status: 400,
                message: "This stream is not configured for recorded video"
            });
        }

        uploadedFilePath = req.file.path;
        const streamKey = stream.streamKey;

        // Validate video file
        const validation = await ErrorHandler.validateVideoFile(uploadedFilePath);
        if (!validation.isValid) {
            return res.status(400).json({
                status: 400,
                message: validation.error
            });
        }

        // Add job to processing queue
        const jobId = await ProcessingQueue.addJob({
            type: 'video_processing',
            data: {
                streamId,
                videoPath: uploadedFilePath,
                streamKey,
                uploadedFiles: [uploadedFilePath]
            },
            priority: 1, // Normal priority
            maxRetries: 3
        });

        // Update stream status
        await Stream.findByIdAndUpdate(streamId, {
            processingStatus: 'queued',
            processingStage: 'queued',
            videoFile: uploadedFilePath
        });

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Video uploaded and queued for processing",
            data: {
                streamId,
                streamKey,
                jobId,
                scheduledStartTime: stream.scheduledStartTime,
                status: 'queued',
                queuePosition: ProcessingQueue.getStats().queueSize
            }
        });

    } catch (error) {
        console.error("Video upload error:", error);

        // Clean up uploaded file on error
        if (uploadedFilePath && fs.existsSync(uploadedFilePath)) {
            await ErrorHandler.safeExecute(() => fs.unlinkSync(uploadedFilePath));
        }

        // Log structured error
        ErrorHandler.logError('VIDEO_UPLOAD_ERROR', {
            streamId: req.params.streamId,
            userId: req.user?._id,
            error: error.message,
            stack: error.stack
        });

        return res.status(500).json({
            status: 500,
            message: "Failed to upload video",
            error: error.message
        });
    }
};



/**
 * Process uploaded video for streaming
 * @param {String} streamId - Stream ID
 * @param {String} videoPath - Path to the uploaded video
 * @param {String} streamKey - Stream key for folder naming
 * @returns {Promise} - Resolves when processing is complete
 */
// async function processVideo(streamId, videoPath, streamKey) {
//     return new Promise(async (resolve, reject) => {
//         try {
//             // Create output directory
//             const mediaRoot = config.mediaServer.http.mediaroot;
//             const outputDir = path.join(mediaRoot, 'recorded', streamKey);

//             if (!fs.existsSync(outputDir)) {
//                 fs.mkdirSync(outputDir, { recursive: true });
//             }

//             // Get video duration (optional - won't fail if can't determine)
//             const duration = await getVideoDuration(videoPath);

//             // Update stream with duration (only if duration was determined)
//             const updateData = {};
//             if (duration !== null && duration !== undefined) {
//                 updateData.duration = duration;
//                 console.log(`Video duration determined: ${duration} seconds`);
//             } else {
//                 console.log('Video duration could not be determined, proceeding without it');
//             }

//             if (Object.keys(updateData).length > 0) {
//                 await Stream.findByIdAndUpdate(streamId, updateData);
//             }

//             // Use the optimized transcoding service
//             const recordedTranscoding = require('../../utils/recorded-transcoding');

//             // Start transcoding with optimized settings
//             const transcodingOptions = {
//                 inputPath: videoPath,
//                 outputDir: outputDir,
//                 streamKey: streamKey,
//                 adaptiveBitrate: config.mediaServer.trans.adaptiveBitrate.enabled,
//                 quality: 'fast', // Use 'fast' preset for better speed/quality balance
//                 deleteOnComplete: true // Delete the original file after transcoding
//             };

//             console.log(`Starting optimized transcoding for recorded stream: ${streamKey}`);
//             const result = await recordedTranscoding.startTranscoding(transcodingOptions);

//             console.log(`Transcoding completed for stream ${streamKey}:`, result);

//             // Update stream status to ready and save S3 playback URLs
//             const s3PlaybackUrls = generateRecordedVideoPlaybackUrls(streamKey);
//             await Stream.findByIdAndUpdate(streamId, {
//                 processingStatus: 'ready',
//                 streamStatus: 'live', // Mark as live so it appears in live streams list
//                 playbackUrls: s3PlaybackUrls
//             });

//             // Create symbolic links between numeric and named variant directories
//             await createVariantSymlinks(streamKey);

//             // Force upload recorded video files to S3
//             await uploadRecordedVideoToS3(streamKey, outputDir);

//             resolve();
//         } catch (error) {
//             console.error("Error processing video:", error);

//             // Update stream status to failed
//             await Stream.findByIdAndUpdate(streamId, { 
//                 processingStatus: 'failed'
//             });

//             reject(error);
//         }
//     });
// }
/**
 * Validate video file before processing
 */
async function validateVideoFile(filePath) {
    try {
        const RecordedVideoProcessor = require('../../utils/recorded-video-processor');
        const videoInfo = await RecordedVideoProcessor.getVideoInfo(filePath);

        // Validate duration (max 2 hours for recorded videos)
        if (videoInfo.duration > 7200) {
            throw new Error('Video duration exceeds maximum allowed (2 hours)');
        }

        // Validate file size (max 500MB)
        if (videoInfo.size > 500 * 1024 * 1024) {
            throw new Error('Video file size exceeds maximum allowed (500MB)');
        }

        return videoInfo;
    } catch (error) {
        throw new Error(`Video validation failed: ${error.message}`);
    }
}

/**
 * Process uploaded video for streaming using dedicated recorded video processor
 */
// async function processVideo(streamId, videoPath, streamKey) {
//     return new Promise(async (resolve, reject) => {
//         try {
//             // Create output directory
//             const mediaRoot = config.mediaServer.http.mediaroot;
//             const outputDir = path.join(mediaRoot, 'recorded', streamKey);

//             if (!fs.existsSync(outputDir)) {
//                 fs.mkdirSync(outputDir, { recursive: true });
//             }

//             // Use the dedicated recorded video processor
//             const RecordedVideoProcessor = require('../../utils/recorded-video-processor');

//             console.log(`Starting recorded video processing for stream: ${streamKey}`);
//             const result = await RecordedVideoProcessor.processRecordedVideo({
//                 inputPath: videoPath,
//                 outputDir: outputDir,
//                 streamKey: streamKey,
//                 deleteOnComplete: true
//             });

//             console.log(`Video processing completed for stream ${streamKey}:`, result);

//             // Update stream with duration and status
//             const updateData = {
//                 processingStatus: 'ready',
//                 streamStatus: 'live', // Mark as live so it appears in streams list
//                 playbackUrls: generateRecordedVideoPlaybackUrls(streamKey)
//             };

//             if (result.duration) {
//                 updateData.duration = result.duration;
//             }

//             await Stream.findByIdAndUpdate(streamId, updateData);

//             // Create symbolic links between numeric and named variant directories
//             await createVariantSymlinks(streamKey);

//             // Upload to S3 if enabled
//             if (config.aws.s3.uploadEnabled) {
//                 await uploadRecordedVideoToS3(streamKey, outputDir);
//             }

//             resolve(result);
//         } catch (error) {
//             console.error("Error processing recorded video:", error);

//             // Update stream status to failed
//             await Stream.findByIdAndUpdate(streamId, {
//                 processingStatus: 'failed'
//             });

//             reject(error);
//         }
//     });
// }
/**
 * Process uploaded video for streaming with proper status management
 * @param {String} streamId - Stream ID
 * @param {String} videoPath - Path to the uploaded video
 * @param {String} streamKey - Stream key for folder naming
 * @returns {Promise} - Resolves when processing is complete
 */

/**
 * Generate local playback URLs for recorded videos
 * @param {String} streamKey - Stream key
 * @returns {Object} - Local playback URLs object
 */
function generateLocalPlaybackUrls(streamKey) {
    const mediaServerHost = config.mediaServer.host;
    const staticFilePort = 8589; // Static file server port

    return {
        hls: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/index.m3u8`,
        dash: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/index.mpd`
    };
}
/**
 * Create master playlist for adaptive bitrate
 */
// function createMasterPlaylist(outputDir, variants) {
//     return new Promise((resolve, reject) => {
//         try {
//             let playlist = '#EXTM3U\n#EXT-X-VERSION:3\n';

//             variants.forEach((variant, index) => {
//                 const bandwidth = parseInt(variant.bitrate.replace('k', '')) * 1000;
//                 playlist += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${variant.width}x${variant.height},NAME="${variant.name}"\n`;
//                 playlist += `${index}/index.m3u8\n`;
//             });

//             fs.writeFileSync(path.join(outputDir, 'master.m3u8'), playlist);
//             console.log('Master playlist created successfully');
//             resolve();
//         } catch (error) {
//             reject(error);
//         }
//     });
// }
function createMasterPlaylist(outputDir, variants) {
    return new Promise((resolve, reject) => {
        try {
            let playlist = '#EXTM3U\n#EXT-X-VERSION:3\n';

            variants.forEach((variant, index) => {
                const bandwidth = parseInt(variant.bitrate.replace('k', '')) * 1000;
                playlist += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${variant.width}x${variant.height},NAME="${variant.name}"\n`;
                playlist += `${index}/index.m3u8\n`;
            });

            fs.writeFileSync(path.join(outputDir, 'master.m3u8'), playlist);
            console.log('Master playlist created successfully');
            resolve();
        } catch (error) {
            reject(error);
        }
    });
}



// async function processVideo(streamId, videoPath, streamKey) {
//     return new Promise(async (resolve, reject) => {
//         try {
//             console.log(`Starting video processing for stream: ${streamKey}`);

//             // Create output directory
//             const mediaRoot = config.mediaServer.http.mediaroot;
//             const outputDir = path.join(mediaRoot, 'recorded', streamKey);

//             if (!fs.existsSync(outputDir)) {
//                 fs.mkdirSync(outputDir, { recursive: true });
//             }

//             // Update status to processing
//             await Stream.findByIdAndUpdate(streamId, {
//                 processingStatus: 'processing',
//                 processingStage: 'transcoding'
//             });

//             // Get video duration (optional - won't fail if can't determine)
//             const duration = await getVideoDuration(videoPath);

//             // Update stream with duration if available
//             const updateData = {};
//             if (duration !== null && duration !== undefined) {
//                 updateData.duration = duration;
//                 console.log(`Video duration determined: ${duration} seconds`);
//             }

//             if (Object.keys(updateData).length > 0) {
//                 await Stream.findByIdAndUpdate(streamId, updateData);
//             }

//             // Use the optimized transcoding service
//             const recordedTranscoding = require('../../utils/recorded-transcoding');

//             // Start transcoding with optimized settings
//             const transcodingOptions = {
//                 inputPath: videoPath,
//                 outputDir: outputDir,
//                 streamKey: streamKey,
//                 adaptiveBitrate: config.mediaServer.trans.adaptiveBitrate.enabled,
//                 quality: 'fast',
//                 deleteOnComplete: true
//             };

//             console.log(`Starting transcoding for recorded stream: ${streamKey}`);

//             // Update processing stage
//             await Stream.findByIdAndUpdate(streamId, {
//                 processingStage: 'transcoding'
//             });

//             const result = await recordedTranscoding.startTranscoding(transcodingOptions);
//             console.log(`Transcoding completed for stream ${streamKey}:`, result);

//             // Update processing stage to uploading
//             await Stream.findByIdAndUpdate(streamId, {
//                 processingStage: 'uploading'
//             });

//             // Create symbolic links between numeric and named variant directories
//             await createVariantSymlinks(streamKey);

//             let s3UploadSuccess = false;
//             let s3PlaybackUrls = null;

//             // Upload to S3 and wait for completion
//             if (config.aws.s3.uploadEnabled) {
//                 try {
//                     console.log(`Starting S3 upload for stream: ${streamKey}`);
//                     await uploadRecordedVideoToS3(streamKey, outputDir);

//                     // Generate S3-based playback URLs after successful upload
//                     s3PlaybackUrls = generateRecordedVideoPlaybackUrls(streamKey);
//                     s3UploadSuccess = true;

//                     console.log(`S3 upload completed successfully for stream: ${streamKey}`);
//                 } catch (s3Error) {
//                     console.error(`S3 upload failed for stream ${streamKey}:`, s3Error);

//                     // Fall back to local URLs if S3 upload fails
//                     s3PlaybackUrls = generateLocalPlaybackUrls(streamKey);
//                     s3UploadSuccess = false;
//                 }
//             } else {
//                 // Use local playback URLs if S3 is disabled
//                 s3PlaybackUrls = generateLocalPlaybackUrls(streamKey);
//                 s3UploadSuccess = true; // Consider it "successful" since S3 is disabled
//             }

//             // Verify files exist and are accessible
//             const masterPlaylistPath = path.join(outputDir, 'master.m3u8');
//             const indexPlaylistPath = path.join(outputDir, 'index.m3u8');

//             const filesReady = fs.existsSync(masterPlaylistPath) || fs.existsSync(indexPlaylistPath);

//             if (!filesReady) {
//                 throw new Error('Playlist files not found after processing');
//             }

//             // Final status update - only set to 'ready' when everything is actually ready
//             const finalUpdateData = {
//                 processingStatus: s3UploadSuccess ? 'ready' : 'upload_failed',
//                 streamStatus: s3UploadSuccess ? 'live' : 'processing',
//                 playbackUrls: s3PlaybackUrls,
//                 processingStage: s3UploadSuccess ? 'completed' : 'upload_failed',
//                 processedAt: new Date(),
//                 s3UploadStatus: s3UploadSuccess ? 'completed' : 'failed'
//             };

//             await Stream.findByIdAndUpdate(streamId, finalUpdateData);

//             if (s3UploadSuccess) {
//                 console.log(`Stream ${streamKey} is now ready for playback`);
//             } else {
//                 console.warn(`Stream ${streamKey} processed but S3 upload failed - using local files`);
//             }

//             resolve(result);
//         } catch (error) {
//             console.error("Error processing video:", error);

//             // Update stream status to failed with detailed error info
//             await Stream.findByIdAndUpdate(streamId, {
//                 processingStatus: 'failed',
//                 processingStage: 'failed',
//                 errorMessage: error.message,
//                 failedAt: new Date()
//             });

//             reject(error);
//         }
//     });
// }
/**
 * Process uploaded video for streaming with proper status management
 * @param {String} streamId - Stream ID  
 * @param {String} videoPath - Path to the uploaded video
 * @param {String} streamKey - Stream key for folder naming
 * @returns {Promise} - Resolves when processing is complete
 */
// async function processVideo(streamId, videoPath, streamKey) {
//     return new Promise(async (resolve, reject) => {
//         try {
//             console.log(`Starting video processing for stream: ${streamKey}`);

//             // Create output directory
//             const mediaRoot = config.mediaServer.http.mediaroot;
//             const outputDir = path.join(mediaRoot, 'recorded', streamKey);

//             if (!fs.existsSync(outputDir)) {
//                 fs.mkdirSync(outputDir, { recursive: true });
//             }

//             // Update status to processing (this is new)
//             await Stream.findByIdAndUpdate(streamId, {
//                 processingStatus: 'processing',
//                 processingStage: 'transcoding'
//             });

//             // Get video duration
//             const duration = await getVideoDuration(videoPath);

//             // Update stream with duration if available
//             if (duration !== null && duration !== undefined) {
//                 await Stream.findByIdAndUpdate(streamId, { duration: duration });
//                 console.log(`Video duration determined: ${duration} seconds`);
//             }

//             // **KEEP YOUR EXISTING WORKING FFMPEG LOGIC HERE**
//             // Use your original FFmpeg transcoding that was working for 4-minute videos

//             const ffmpegPath = config.mediaServer.trans.ffmpeg;
//             const variants = config.mediaServer.trans.adaptiveBitrate.variantsConfig;

//             // Create variant directories
//             variants.forEach((variant, index) => {
//                 const variantDir = path.join(outputDir, index.toString());
//                 if (!fs.existsSync(variantDir)) {
//                     fs.mkdirSync(variantDir, { recursive: true });
//                 }
//             });

//             // Build FFmpeg command - USE YOUR EXISTING WORKING CONFIGURATION
//             // const args = [
//             //     '-i', videoPath,
//             //     '-c:a', 'aac',
//             //     '-ar', '48000',
//             //     '-c:v', 'libx264',
//             //     '-preset', 'faster', // Keep your existing preset
//             //     '-crf', '28', // Keep your existing CRF
//             //     '-g', '48', // Keep your existing GOP
//             //     '-keyint_min', '48',
//             //     '-sc_threshold', '0',
//             //     '-profile:v', 'main',
//             //     '-level', '4.0',
//             //     '-hls_time', '4', // Keep your existing segment time
//             //     '-hls_list_size', '6', // Keep your existing list size 
//             //     '-hls_flags', 'independent_segments',
//             //     '-hls_segment_type', 'mpegts',
//             //     '-start_number', '0',
//             //     '-master_pl_name', 'master.m3u8'
//             // ];
//             // In the processVideo function, replace the FFmpeg args section:
//             const args = [
//                 '-i', videoPath,
//                 '-c:a', 'aac',
//                 '-ar', '48000',
//                 '-ac', '2',
//                 '-c:v', 'libx264',
//                 '-preset', 'medium', // Changed from 'faster' to 'medium' for better quality
//                 '-crf', '23', // Changed from '28' to '23' for better quality

//                 // CRITICAL FIX: Proper keyframe interval that aligns with segments
//                 '-g', '100', // 100 frames = ~4 seconds at 25fps  
//                 '-keyint_min', '100',
//                 '-sc_threshold', '0', // Disable scene change detection
//                 '-force_key_frames', 'expr:gte(t,n_forced*4)', // Force keyframes every 4 seconds

//                 '-profile:v', 'high', // Changed from 'main' to 'high'
//                 '-level', '4.0',
//                 '-movflags', '+faststart', // Add fast start for better streaming

//                 // HLS specific settings optimized for recorded content
//                 '-f', 'hls',
//                 '-hls_time', '4', // 4-second segments
//                 '-hls_list_size', '0', // Keep all segments (important for recorded content)
//                 '-hls_flags', 'independent_segments+program_date_time',
//                 '-hls_segment_type', 'mpegts',
//                 '-hls_init_time', '4', // Ensure consistent initial segment duration
//                 '-start_number', '0',
//                 '-master_pl_name', 'master.m3u8'
//             ];


//             // Add your existing variant mapping logic
//             let variantMaps = [];

//             variants.forEach((variant, index) => {
//                 args.push('-map', '0:v:0');
//                 args.push(`-s:v:${index}`, `${variant.width}x${variant.height}`);
//                 args.push(`-b:v:${index}`, variant.bitrate);
//                 args.push(`-maxrate:v:${index}`, variant.bitrate);
//                 args.push(`-bufsize:v:${index}`, `${parseInt(variant.bitrate.replace('k', '')) * 2}k`);

//                 args.push('-map', '0:a:0?');
//                 args.push(`-b:a:${index}`, variant.audio || '128k');

//                 variantMaps.push(`v:${index},a:${index}`);
//             });

//             args.push('-var_stream_map', variantMaps.join(' '));
//             args.push('-hls_segment_filename', path.join(outputDir, '%v', 'segment_%d.ts'));
//             args.push(path.join(outputDir, '%v', 'index.m3u8'));

//             console.log(`Starting FFmpeg for recorded video: ${streamKey}`);

//             // Execute FFmpeg with your working settings
//             const { spawn } = require('child_process');
//             const ffmpegProcess = spawn(ffmpegPath, args);

//             let stderr = '';

//             ffmpegProcess.stdout.on('data', (data) => {
//                 console.log(`[FFmpeg stdout] ${data.toString().trim()}`);
//             });

//             ffmpegProcess.stderr.on('data', (data) => {
//                 stderr += data.toString();
//                 console.log(`[FFmpeg stderr] ${data.toString().trim()}`);
//             });

//             ffmpegProcess.on('close', async (code) => {
//                 try {
//                     if (code === 0) {
//                         console.log(`FFmpeg completed successfully for ${streamKey}`);

//                         // Create master playlist
//                         await createMasterPlaylist(outputDir, variants);

//                         // Create redirect index.m3u8
//                         const redirectPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:PROGRAM-ID=1\nmaster.m3u8\n';
//                         fs.writeFileSync(path.join(outputDir, 'index.m3u8'), redirectPlaylist);

//                         // Create symbolic links
//                         await createVariantSymlinks(streamKey);

//                         // Update status to uploading (new status management)
//                         await Stream.findByIdAndUpdate(streamId, {
//                             processingStage: 'uploading'
//                         });

//                         let finalStatus = 'ready';
//                         let playbackUrls = null;

//                         // Upload to S3 if enabled and wait for completion
//                         if (config.aws.s3.uploadEnabled) {
//                             try {
//                                 console.log(`Starting S3 upload for stream: ${streamKey}`);
//                                 await uploadRecordedVideoToS3(streamKey, outputDir);
//                                 playbackUrls = generateRecordedVideoPlaybackUrls(streamKey);
//                                 console.log(`S3 upload completed for stream: ${streamKey}`);
//                             } catch (s3Error) {
//                                 console.error(`S3 upload failed for stream ${streamKey}:`, s3Error);
//                                 finalStatus = 'ready'; // Still mark as ready for local playback
//                                 playbackUrls = generateRecordedVideoPlaybackUrls(streamKey);
//                             }
//                         } else {
//                             playbackUrls = generateRecordedVideoPlaybackUrls(streamKey);
//                         }

//                         // **ONLY UPDATE STATUS TO 'ready' WHEN EVERYTHING IS ACTUALLY READY**
//                         await Stream.findByIdAndUpdate(streamId, {
//                             processingStatus: finalStatus,
//                             streamStatus: 'live',
//                             playbackUrls: playbackUrls,
//                             processingStage: 'completed',
//                             processedAt: new Date()
//                         });

//                         console.log(`Stream ${streamKey} is now ready for playback`);
//                         resolve({ success: true, outputDir });

//                     } else {
//                         throw new Error(`FFmpeg failed with code ${code}: ${stderr}`);
//                     }
//                 } catch (error) {
//                     await Stream.findByIdAndUpdate(streamId, {
//                         processingStatus: 'failed',
//                         processingStage: 'failed',
//                         errorMessage: error.message
//                     });
//                     reject(error);
//                 }
//             });

//             ffmpegProcess.on('error', async (err) => {
//                 console.error(`FFmpeg process error: ${err.message}`);
//                 await Stream.findByIdAndUpdate(streamId, {
//                     processingStatus: 'failed',
//                     processingStage: 'failed',
//                     errorMessage: err.message
//                 });
//                 reject(err);
//             });

//         } catch (error) {
//             console.error("Error processing video:", error);
//             await Stream.findByIdAndUpdate(streamId, {
//                 processingStatus: 'failed',
//                 processingStage: 'failed',
//                 errorMessage: error.message
//             });
//             reject(error);
//         }
//     });
// }
/**
 * Generate variant information for adaptive bitrate
 */
function generateVariantInfo(streamKey) {
    const variants = config.mediaServer.trans.adaptiveBitrate.variantsConfig;

    return variants.map((variant, index) => ({
        name: variant.name,
        resolution: `${variant.width}x${variant.height}`,
        bitrate: variant.bitrate,
        url: generateRecordedVideoPlaybackUrls(streamKey).hls.replace('/index.m3u8', `/${index}/index.m3u8`)
    }));
}

/**
 * Check if recorded video files exist
 */
async function checkRecordedFiles(streamKey) {
    const mediaRoot = config.mediaServer.http.mediaroot;
    const outputDir = path.join(mediaRoot, 'recorded', streamKey);

    const fileCheck = {
        directoryExists: fs.existsSync(outputDir),
        masterPlaylistExists: fs.existsSync(path.join(outputDir, 'master.m3u8')),
        indexPlaylistExists: fs.existsSync(path.join(outputDir, 'index.m3u8')),
        variantDirectories: [],
        variantPlaylists: {}
    };

    if (fileCheck.directoryExists) {
        const files = fs.readdirSync(outputDir);
        fileCheck.variantDirectories = files.filter(f =>
            fs.statSync(path.join(outputDir, f)).isDirectory()
        );

        fileCheck.variantDirectories.forEach(dir => {
            fileCheck.variantPlaylists[dir] = fs.existsSync(
                path.join(outputDir, dir, 'index.m3u8')
            );
        });
    }

    return fileCheck;
}


async function processVideo(streamId, videoPath, streamKey) {
    return new Promise(async (resolve, reject) => {
        try {
            console.log(`Starting video processing for stream: ${streamKey}`);

            // Create output directory
            const mediaRoot = config.mediaServer.http.mediaroot;
            const outputDir = path.join(mediaRoot, 'recorded', streamKey);

            if (!fs.existsSync(outputDir)) {
                fs.mkdirSync(outputDir, { recursive: true });
            }

            // Update status to processing
            await Stream.findByIdAndUpdate(streamId, {
                processingStatus: 'processing',
                processingStage: 'transcoding',
                s3UploadStatus: 'pending' // Initialize S3 status
            });

            // Get video duration
            const duration = await getVideoDuration(videoPath);

            // Update stream with duration if available
            if (duration !== null && duration !== undefined) {
                await Stream.findByIdAndUpdate(streamId, { duration: duration });
                console.log(`Video duration determined: ${duration} seconds`);
            }

            const ffmpegPath = config.mediaServer.trans.ffmpeg;
            const variants = config.mediaServer.trans.adaptiveBitrate.variantsConfig;

            // Create variant directories
            variants.forEach((variant, index) => {
                const variantDir = path.join(outputDir, index.toString());
                if (!fs.existsSync(variantDir)) {
                    fs.mkdirSync(variantDir, { recursive: true });
                }
            });

            // Updated FFmpeg args with better settings for recorded videos
            const args = [
                '-i', videoPath,
                '-c:a', 'aac',
                '-ar', '48000',
                '-ac', '2',
                '-c:v', 'libx264',
                '-preset', 'medium', // Better quality for recorded content
                '-crf', '23', // Better quality

                // CRITICAL FIX: Proper keyframe interval that aligns with segments
                '-g', '100', // 100 frames = ~4 seconds at 25fps  
                '-keyint_min', '100',
                '-sc_threshold', '0', // Disable scene change detection
                '-force_key_frames', 'expr:gte(t,n_forced*4)', // Force keyframes every 4 seconds

                '-profile:v', 'high',
                '-level', '4.0',
                '-movflags', '+faststart', // Add fast start for better streaming

                // HLS specific settings optimized for recorded content
                '-f', 'hls',
                '-hls_time', '4', // 4-second segments
                '-hls_list_size', '0', // Keep all segments (important for recorded content)
                '-hls_flags', 'independent_segments+program_date_time',
                '-hls_segment_type', 'mpegts',
                '-hls_init_time', '4', // Ensure consistent initial segment duration
                '-start_number', '0',
                '-master_pl_name', 'master.m3u8'
            ];

            // Add variant mapping logic
            let variantMaps = [];

            variants.forEach((variant, index) => {
                args.push('-map', '0:v:0');
                args.push(`-s:v:${index}`, `${variant.width}x${variant.height}`);
                args.push(`-b:v:${index}`, variant.bitrate);
                args.push(`-maxrate:v:${index}`, variant.bitrate);
                args.push(`-bufsize:v:${index}`, `${parseInt(variant.bitrate.replace('k', '')) * 2}k`);

                args.push('-map', '0:a:0?');
                args.push(`-b:a:${index}`, variant.audio || '128k');

                variantMaps.push(`v:${index},a:${index}`);
            });

            args.push('-var_stream_map', variantMaps.join(' '));
            args.push('-hls_segment_filename', path.join(outputDir, '%v', 'segment_%d.ts'));
            args.push(path.join(outputDir, '%v', 'index.m3u8'));

            console.log(`Starting FFmpeg for recorded video: ${streamKey}`);

            // Execute FFmpeg
            const { spawn } = require('child_process');
            const ffmpegProcess = spawn(ffmpegPath, args);

            let stderr = '';

            ffmpegProcess.stdout.on('data', (data) => {
                console.log(`[FFmpeg stdout] ${data.toString().trim()}`);
            });

            ffmpegProcess.stderr.on('data', (data) => {
                stderr += data.toString();
                console.log(`[FFmpeg stderr] ${data.toString().trim()}`);
            });

            ffmpegProcess.on('close', async (code) => {
                try {
                    if (code === 0) {
                        console.log(`FFmpeg completed successfully for ${streamKey}`);

                        // Create master playlist
                        await createMasterPlaylist(outputDir, variants);

                        // Create redirect index.m3u8
                        const redirectPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:PROGRAM-ID=1\nmaster.m3u8\n';
                        fs.writeFileSync(path.join(outputDir, 'index.m3u8'), redirectPlaylist);

                        // Create symbolic links
                        await createVariantSymlinks(streamKey);

                        // IMPORTANT: Update processingStage to 'uploading' BEFORE starting S3 upload
                        await Stream.findByIdAndUpdate(streamId, {
                            processingStage: 'uploading'
                        });

                        let s3Status = 'pending';
                        let playbackUrls = null;

                        // Upload to S3 if enabled
                        if (config.aws.s3.uploadEnabled) {
                            try {
                                console.log(`Starting S3 upload for stream: ${streamKey}`);

                                // Update S3 status to in_progress
                                await Stream.findByIdAndUpdate(streamId, {
                                    s3UploadStatus: 'in_progress'
                                });

                                await uploadRecordedVideoToS3(streamKey, outputDir);
                                playbackUrls = generateRecordedVideoPlaybackUrls(streamKey);
                                s3Status = 'completed';

                                console.log(`S3 upload completed for stream: ${streamKey}`);
                            } catch (s3Error) {
                                console.error(`S3 upload failed for stream ${streamKey}:`, s3Error);
                                s3Status = 'failed';
                                // Still use S3 URLs but mark as failed
                                playbackUrls = generateRecordedVideoPlaybackUrls(streamKey);
                            }
                        } else {
                            playbackUrls = generateRecordedVideoPlaybackUrls(streamKey);
                            s3Status = 'not_required'; // S3 disabled
                        }

                        // CRITICAL FIX: Only set processingStatus to 'ready' when EVERYTHING is done
                        await Stream.findByIdAndUpdate(streamId, {
                            processingStatus: 'ready',     // Set to ready only at the very end
                            streamStatus: 'live',
                            playbackUrls: playbackUrls,
                            processingStage: 'completed',  // CRITICAL: Set to 'completed' only when everything is done
                            processedAt: new Date(),
                            s3UploadStatus: s3Status
                        });

                        console.log(`Stream ${streamKey} is now ready for playback`);
                        resolve({ success: true, outputDir });

                    } else {
                        throw new Error(`FFmpeg failed with code ${code}: ${stderr}`);
                    }
                } catch (error) {
                    await Stream.findByIdAndUpdate(streamId, {
                        processingStatus: 'failed',
                        processingStage: 'failed',
                        errorMessage: error.message,
                        s3UploadStatus: 'failed'
                    });
                    reject(error);
                }
            });

            ffmpegProcess.on('error', async (err) => {
                console.error(`FFmpeg process error: ${err.message}`);
                await Stream.findByIdAndUpdate(streamId, {
                    processingStatus: 'failed',
                    processingStage: 'failed',
                    errorMessage: err.message,
                    s3UploadStatus: 'failed'
                });
                reject(err);
            });

        } catch (error) {
            console.error("Error processing video:", error);
            await Stream.findByIdAndUpdate(streamId, {
                processingStatus: 'failed',
                processingStage: 'failed',
                errorMessage: error.message,
                s3UploadStatus: 'failed'
            });
            reject(error);
        }
    });
}


/**
 * Process video with adaptive bitrate
 * @param {String} streamId - Stream ID
 * @param {String} videoPath - Path to the uploaded video
 * @param {String} outputDir - Output directory
 * @param {String} streamKey - Stream key
 * @returns {Promise} - Resolves when processing is complete
 */
async function processAdaptiveBitrate(streamId, videoPath, outputDir, streamKey) {
    return new Promise((resolve, reject) => {
        try {
            const ffmpegPath = config.mediaServer.trans.ffmpeg;
            const variants = config.mediaServer.trans.adaptiveBitrate.variantsConfig;
            const segmentLength = config.mediaServer.trans.hlsSettings.segmentLength;
            const listSize = config.mediaServer.trans.hlsSettings.listSize;

            // Create variant directories
            variants.forEach(variant => {
                const variantDir = path.join(outputDir, variant.name);
                if (!fs.existsSync(variantDir)) {
                    fs.mkdirSync(variantDir, { recursive: true });
                }
            });

            // Build FFmpeg arguments for adaptive bitrate
            const args = [
                '-i', videoPath,
                '-c:a', 'aac',
                '-ar', '48000',
                '-c:v', 'libx264',
                '-preset', 'fast', // Changed from 'medium' to 'fast' for faster transcoding
                '-g', `${segmentLength * 30}`, // GOP size
                '-keyint_min', `${segmentLength * 30}`, // Minimum GOP size
                '-sc_threshold', '0', // Disable scene detection
                '-profile:v', 'main',
                '-level', '3.1',
                '-hls_time', `${segmentLength}`,
                '-hls_list_size', `${listSize}`,
                '-hls_flags', 'independent_segments',
                '-hls_segment_type', 'mpegts',
                '-start_number', '0',
                '-master_pl_name', 'master.m3u8',
            ];

            // Add variant-specific options
            let variantMaps = [];

            variants.forEach((variant, index) => {
                // Video stream
                args.push(`-map`, `0:v:0`);
                args.push(`-s:v:${index}`, `${variant.width}x${variant.height}`);
                args.push(`-b:v:${index}`, variant.bitrate);

                // Audio stream (if available)
                args.push(`-map`, `0:a:0?`);
                args.push(`-b:a:${index}`, variant.audio || '128k');

                // Add to variant map
                variantMaps.push(`v:${index},a:${index}`);
            });

            // Add var_stream_map (fixed)
            args.push(`-var_stream_map`, variantMaps.join(' '));

            // Add output path for segments
            args.push(`-hls_segment_filename`, path.join(outputDir, '%v', 'segment_%d.ts'));

            // Add output path for playlists
            args.push(path.join(outputDir, '%v', 'index.m3u8'));

            console.log(`Starting FFmpeg for recorded stream: ${streamKey}`);
            console.log(`FFmpeg command: ${ffmpegPath} ${args.join(' ')}`);

            const ffmpegProcess = spawn(ffmpegPath, args);

            ffmpegProcess.stdout.on('data', (data) => {
                console.log(`[FFmpeg stdout] ${data.toString()}`);
            });

            ffmpegProcess.stderr.on('data', (data) => {
                console.log(`[FFmpeg stderr] ${data.toString()}`);
            });

            ffmpegProcess.on('close', (code) => {
                if (code === 0) {
                    console.log(`FFmpeg process completed successfully for stream: ${streamKey}`);

                    // Create master playlist manually to ensure it's correct
                    const masterPlaylist = createMasterPlaylist(variants, streamKey);
                    fs.writeFileSync(path.join(outputDir, 'master.m3u8'), masterPlaylist);

                    // Create a simple index.m3u8 that redirects to master.m3u8
                    const redirectPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:PROGRAM-ID=1\nmaster.m3u8\n';
                    fs.writeFileSync(path.join(outputDir, 'index.m3u8'), redirectPlaylist);

                    resolve();
                } else {
                    console.error(`FFmpeg process failed with code ${code} for stream: ${streamKey}`);
                    reject(new Error(`FFmpeg process failed with code ${code}`));
                }
            });

            ffmpegProcess.on('error', (err) => {
                console.error(`FFmpeg process error for stream: ${streamKey}`, err);
                reject(err);
            });
        } catch (error) {
            console.error("Error in adaptive bitrate processing:", error);
            reject(error);
        }
    });
}
/**
 * Calculate estimated time remaining for processing
 * @param {Date} startTime - When processing started
 * @param {Number} duration - Video duration in seconds
 * @returns {Number} - Estimated seconds remaining
 */
function calculateEstimatedTimeRemaining(startTime, duration) {
    if (!duration) return null;

    const elapsedTime = (Date.now() - new Date(startTime).getTime()) / 1000;
    const estimatedTotalTime = duration * 0.3; // Rough estimate: 30% of video duration for processing
    const remaining = Math.max(0, estimatedTotalTime - elapsedTime);

    return Math.round(remaining);
}

/**
 * Process video with standard HLS
 * @param {String} streamId - Stream ID
 * @param {String} videoPath - Path to the uploaded video
 * @param {String} outputDir - Output directory
 * @param {String} streamKey - Stream key
 * @returns {Promise} - Resolves when processing is complete
 */
async function processStandardHLS(streamId, videoPath, outputDir, streamKey) {
    return new Promise((resolve, reject) => {
        try {
            const ffmpegPath = config.mediaServer.trans.ffmpeg;
            const segmentLength = config.mediaServer.trans.hlsSettings.segmentLength;
            const listSize = config.mediaServer.trans.hlsSettings.listSize;

            // Build FFmpeg arguments for standard HLS
            const args = [
                '-i', videoPath,
                '-c:v', 'libx264',
                '-preset', 'fast', // Changed from 'medium' to 'fast' for faster transcoding
                '-c:a', 'aac',
                '-ar', '48000',
                '-b:v', '2500k', // Standard bitrate
                '-g', `${segmentLength * 30}`, // GOP size
                '-keyint_min', `${segmentLength * 30}`, // Minimum GOP size
                '-sc_threshold', '0', // Disable scene detection
                '-profile:v', 'main',
                '-level', '3.1',
                '-f', 'hls',
                '-hls_time', `${segmentLength}`,
                '-hls_list_size', `${listSize}`,
                '-hls_flags', 'independent_segments+delete_segments',
                '-hls_segment_type', 'mpegts',
                '-hls_segment_filename', path.join(outputDir, 'segment_%d.ts'),
                path.join(outputDir, 'index.m3u8')
            ];

            console.log(`Starting FFmpeg for recorded stream: ${streamKey}`);
            console.log(`FFmpeg command: ${ffmpegPath} ${args.join(' ')}`);

            const ffmpegProcess = spawn(ffmpegPath, args);

            ffmpegProcess.stdout.on('data', (data) => {
                console.log(`[FFmpeg stdout] ${data.toString()}`);
            });

            ffmpegProcess.stderr.on('data', (data) => {
                console.log(`[FFmpeg stderr] ${data.toString()}`);
            });

            ffmpegProcess.on('close', (code) => {
                if (code === 0) {
                    console.log(`FFmpeg process completed successfully for stream: ${streamKey}`);

                    // Create a master playlist that points to the index.m3u8 for compatibility
                    const masterPlaylist = '#EXTM3U\n' +
                        '#EXT-X-VERSION:3\n' +
                        '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\n' +
                        'index.m3u8\n';
                    fs.writeFileSync(path.join(outputDir, 'master.m3u8'), masterPlaylist);

                    resolve();
                } else {
                    console.error(`FFmpeg process failed with code ${code} for stream: ${streamKey}`);
                    reject(new Error(`FFmpeg process failed with code ${code}`));
                }
            });

            ffmpegProcess.on('error', (err) => {
                console.error(`FFmpeg process error for stream: ${streamKey}`, err);
                reject(err);
            });
        } catch (error) {
            console.error("Error in standard HLS processing:", error);
            reject(error);
        }
    });
}

/**
 * Create master playlist for adaptive bitrate streaming
 * @param {Array} variants - Array of variant configurations
 * @param {String} streamKey - Stream key
 * @returns {String} - Master playlist content
 */
function createMasterPlaylist(variants, streamKey) {
    let playlist = '#EXTM3U\n';
    playlist += '#EXT-X-VERSION:3\n';

    variants.forEach(variant => {
        const bandwidth = parseInt(variant.bitrate.replace('k', '')) * 1000;
        playlist += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${variant.width}x${variant.height},NAME="${variant.name}"\n`;
        playlist += `${variant.name}/index.m3u8\n`;
    });

    return playlist;
}

/**
 * Get video duration using FFmpeg
 * @param {String} videoPath - Path to video file
 * @returns {Promise<Number>} - Video duration in seconds
 */
async function getVideoDuration(videoPath) {
    return new Promise((resolve, reject) => {
        // Get ffprobe path - try multiple approaches
        let ffprobePath;

        // Check if FFPROBE_PATH is explicitly set
        if (process.env.FFPROBE_PATH) {
            ffprobePath = process.env.FFPROBE_PATH;
        } else {
            // Try to derive from FFMPEG_PATH
            const ffmpegPath = config.mediaServer.trans.ffmpeg;

            if (ffmpegPath.includes('ffmpeg.exe')) {
                // Windows: replace ffmpeg.exe with ffprobe.exe
                ffprobePath = ffmpegPath.replace('ffmpeg.exe', 'ffprobe.exe');
            } else if (ffmpegPath.includes('/ffmpeg')) {
                // Linux/Mac: replace /ffmpeg with /ffprobe
                ffprobePath = ffmpegPath.replace('/ffmpeg', '/ffprobe');
            } else if (ffmpegPath === 'ffmpeg') {
                // Simple command name - use ffprobe
                ffprobePath = 'ffprobe';
            } else {
                // Fallback: try to replace ffmpeg with ffprobe
                ffprobePath = ffmpegPath.replace('ffmpeg', 'ffprobe');
            }
        }

        console.log(`Using ffprobe path: ${ffprobePath}`);

        const args = [
            '-v', 'error',
            '-show_entries', 'format=duration',
            '-of', 'default=noprint_wrappers=1:nokey=1',
            videoPath
        ];

        const ffprobeProcess = spawn(ffprobePath, args);

        let output = '';

        ffprobeProcess.stdout.on('data', (data) => {
            output += data.toString();
        });

        ffprobeProcess.on('close', (code) => {
            if (code === 0) {
                const duration = parseFloat(output.trim());
                resolve(duration);
            } else {
                reject(new Error(`FFprobe process failed with code ${code}`));
            }
        });

        ffprobeProcess.on('error', (err) => {
            console.error(`FFprobe error: ${err.message}`);

            // Fallback: try using ffmpeg to get duration
            console.log('Trying fallback method with ffmpeg...');
            getVideoDurationWithFFmpeg(videoPath)
                .then(resolve)
                .catch((fallbackErr) => {
                    console.error(`FFmpeg fallback also failed: ${fallbackErr.message}`);
                    // If both fail, resolve with null duration
                    console.log('Setting duration to null due to probe failures');
                    resolve(null);
                });
        });
    });
}

/**
 * Fallback method to get video duration using FFmpeg
 * @param {String} videoPath - Path to video file
 * @returns {Promise<Number>} - Video duration in seconds
 */
async function getVideoDurationWithFFmpeg(videoPath) {
    return new Promise((resolve, reject) => {
        const ffmpegPath = config.mediaServer.trans.ffmpeg;

        const args = [
            '-i', videoPath,
            '-f', 'null',
            '-'
        ];

        console.log(`Using ffmpeg fallback: ${ffmpegPath}`);

        const ffmpegProcess = spawn(ffmpegPath, args);

        let stderr = '';

        ffmpegProcess.stderr.on('data', (data) => {
            stderr += data.toString();
        });

        ffmpegProcess.on('close', (code) => {
            // FFmpeg writes info to stderr, look for duration
            const durationMatch = stderr.match(/Duration: (\d{2}):(\d{2}):(\d{2}\.\d{2})/);

            if (durationMatch) {
                const hours = parseInt(durationMatch[1]);
                const minutes = parseInt(durationMatch[2]);
                const seconds = parseFloat(durationMatch[3]);
                const totalSeconds = hours * 3600 + minutes * 60 + seconds;

                console.log(`Duration extracted from ffmpeg: ${totalSeconds} seconds`);
                resolve(totalSeconds);
            } else {
                reject(new Error('Could not extract duration from ffmpeg output'));
            }
        });

        ffmpegProcess.on('error', (err) => {
            reject(err);
        });
    });
}

/**
 * Create symbolic links between numeric and named variant directories
 * @param {String} streamKey - Stream key
 */
async function createVariantSymlinks(streamKey) {
    try {
        const mediaRoot = config.mediaServer.http.mediaroot;
        const recordedDir = path.join(mediaRoot, 'recorded', streamKey);

        if (!fs.existsSync(recordedDir)) {
            console.log(`Recorded directory does not exist: ${recordedDir}`);
            return;
        }

        // Map between numeric and named variants
        const variantMap = {
            '0': '720p',
            '1': '480p',
            '2': '360p'
        };

        // Check for numeric directories and create symbolic links to named directories
        for (const [numDir, namedDir] of Object.entries(variantMap)) {
            const numDirPath = path.join(recordedDir, numDir);
            const namedDirPath = path.join(recordedDir, namedDir);

            // Check if numeric directory exists
            if (fs.existsSync(numDirPath)) {
                // Create named directory if it doesn't exist
                if (!fs.existsSync(namedDirPath)) {
                    try {
                        // Create directory
                        fs.mkdirSync(namedDirPath, { recursive: true });

                        // Copy index.m3u8 from numeric to named directory
                        const numIndexPath = path.join(numDirPath, 'index.m3u8');
                        const namedIndexPath = path.join(namedDirPath, 'index.m3u8');

                        if (fs.existsSync(numIndexPath)) {
                            fs.copyFileSync(numIndexPath, namedIndexPath);
                            console.log(`Copied index.m3u8 from ${numDir} to ${namedDir} for stream ${streamKey}`);
                        }

                        // Create symbolic links for all segment files
                        const segmentFiles = fs.readdirSync(numDirPath).filter(file => file.endsWith('.ts'));
                        for (const segFile of segmentFiles) {
                            const sourcePath = path.join(numDirPath, segFile);
                            const targetPath = path.join(namedDirPath, segFile);
                            fs.copyFileSync(sourcePath, targetPath);
                        }

                        console.log(`Created symlinks for ${segmentFiles.length} segment files from ${numDir} to ${namedDir} for stream ${streamKey}`);
                    } catch (error) {
                        console.error(`Error creating symlinks for ${namedDir}: ${error.message}`);
                    }
                }
            }
        }
    } catch (error) {
        console.error(`Error creating variant symlinks: ${error.message}`);
    }
}

/**
 * Get recorded stream status
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with stream status
 */
const getRecordedStreamStatus = async (req, res) => {
    try {
        const { streamId } = req.params;

        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }

        // Find the stream
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }

        // Verify this is a recorded stream
        if (!stream.isRecorded) {
            return res.status(400).json({
                status: 400,
                message: "This is not a recorded stream"
            });
        }

        // Get server hostname from config
        const mediaServerHost = config.mediaServer.host;
        const httpPort = config.mediaServer.http.port;
        const staticFilePort = 8589; // Static file server serves recorded videos on port 8589

        console.log(`Using media server host: ${mediaServerHost}:${staticFilePort}`);
        const mediaRoot = config.mediaServer.http.mediaroot;
        const recordedDir = path.join(mediaRoot, 'recorded', stream.streamKey);

        // Check if the stream is processing but files exist
        if (stream.processingStatus === 'processing') {
            // Check if master playlist exists
            const masterPlaylistPath = path.join(recordedDir, 'master.m3u8');
            const indexPlaylistPath = path.join(recordedDir, 'index.m3u8');

            const masterExists = fs.existsSync(masterPlaylistPath);
            const indexExists = fs.existsSync(indexPlaylistPath);

            // If either playlist exists, check if there are variant directories with playlists
            let variantsReady = false;
            if (masterExists || indexExists) {
                try {
                    // Check for variant directories
                    const dirs = fs.readdirSync(recordedDir, { withFileTypes: true })
                        .filter(dirent => dirent.isDirectory())
                        .map(dirent => dirent.name);

                    // Check if at least one variant has an index.m3u8 file
                    for (const dir of dirs) {
                        const variantPlaylist = path.join(recordedDir, dir, 'index.m3u8');
                        if (fs.existsSync(variantPlaylist)) {
                            variantsReady = true;
                            break;
                        }
                    }
                } catch (error) {
                    console.error(`Error checking variant directories: ${error.message}`);
                }
            }

            // If playlists exist and at least one variant is ready, update status to ready
            if ((masterExists || indexExists) && variantsReady) {
                console.log(`Playlists exist for stream ${stream.streamKey}, updating status to ready`);
                stream.processingStatus = 'ready';
                await stream.save();

                // Create symbolic links between numeric and named variant directories
                await createVariantSymlinks(stream.streamKey);
            } else {
                // Check if we're still actively transcoding
                const recordedTranscoding = require('../../utils/recorded-transcoding');
                const jobs = recordedTranscoding.getAllJobs();
                const activeJob = jobs.find(job => job.streamKey === stream.streamKey && job.status === 'running');

                if (!activeJob) {
                    // If no active job is found and it's been processing for more than 5 minutes, mark as failed
                    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
                    if (stream.updatedAt < fiveMinutesAgo) {
                        console.log(`No active transcoding job for stream ${stream.streamKey} and it's been processing for over 5 minutes, marking as failed`);
                        stream.processingStatus = 'failed';
                        await stream.save();
                    }
                }
            }
        }

        // Prepare response
        // const response = {
        //     streamId: stream._id,
        //     streamKey: stream.streamKey,
        //     title: stream.title,
        //     processingStatus: stream.processingStatus,
        //     duration: stream.duration,
        //     playbackUrls: stream.playbackUrls || generateRecordedVideoPlaybackUrls(stream.streamKey)
        // };
        // In getRecordedStreamStatus function, around line 799
        // Around line 799 in getRecordedStreamStatus function
        const response = {
            streamId: stream._id,
            streamKey: stream.streamKey,
            title: stream.title,
            processingStatus: stream.processingStatus,
            processingStage: stream.processingStage || 'pending',
            s3UploadStatus: stream.s3UploadStatus || 'pending',
            duration: stream.duration,
            playbackUrls: stream.processingStatus === 'ready' ?
                (stream.playbackUrls || generateRecordedVideoPlaybackUrls(stream.streamKey)) : null,
            // Fix this logic - ready means ready, regardless of S3 status
            isReadyForStreaming: stream.processingStatus === 'ready' && stream.processingStage === 'completed',
            processedAt: stream.processedAt,
            errorMessage: stream.errorMessage,
            adaptiveBitrate: config.mediaServer.trans.adaptiveBitrate.enabled,
            adaptiveBitrateInfo: stream.processingStatus === 'ready' ? {
                masterPlaylist: `${config.mediaServer.host}:${config.mediaServer.port}/recorded/${stream.streamKey}/master.m3u8`,
                variants: generateVariantInfo(stream.streamKey)
            } : null,
            fileCheck: stream.processingStatus === 'ready' ? await checkRecordedFiles(stream.streamKey) : null
        };



        // Get variant directories that actually have content
        let variantDirs = [];
        try {
            if (fs.existsSync(recordedDir)) {
                const allDirs = fs.readdirSync(recordedDir, { withFileTypes: true })
                    .filter(dirent => dirent.isDirectory())
                    .map(dirent => dirent.name)
                    .filter(name => !isNaN(parseInt(name))); // Only include numeric directories

                // Filter to only include directories that have playlists or segments
                variantDirs = allDirs.filter(dir => {
                    const variantPath = path.join(recordedDir, dir);
                    try {
                        const files = fs.readdirSync(variantPath);
                        const hasPlaylist = files.includes('index.m3u8');
                        const hasSegments = files.some(f => f.endsWith('.ts'));
                        return hasPlaylist || hasSegments;
                    } catch (err) {
                        return false;
                    }
                });

                console.log(`Found ${allDirs.length} total variant directories, ${variantDirs.length} with content: ${variantDirs.join(', ')}`);
            }
        } catch (error) {
            console.error(`Error reading variant directories: ${error.message}`);
        }

        // If adaptive bitrate is enabled, include variant information
        if (config.mediaServer.trans.adaptiveBitrate.enabled && stream.processingStatus === 'ready') {
            response.adaptiveBitrate = true;

            // Map the variant configurations to the actual directories
            response.adaptiveBitrateInfo = {
                masterPlaylist: `http://${mediaServerHost}:${staticFilePort}/recorded/${stream.streamKey}/master.m3u8`,
                variants: config.mediaServer.trans.adaptiveBitrate.variantsConfig.map((variant, index) => {
                    // Use the index as the directory name if it exists in variantDirs
                    const dirName = variantDirs.includes(index.toString()) ? index.toString() : variant.name;

                    return {
                        name: variant.name,
                        resolution: `${variant.width}x${variant.height}`,
                        bitrate: variant.bitrate,
                        url: generateVariantPlaybackUrl(stream.streamKey, dirName)
                    };
                })
            };
        }

        // Add file existence check and auto-fix missing files
        if (stream.processingStatus === 'ready') {
            try {
                const masterPlaylistPath = path.join(recordedDir, 'master.m3u8');
                const indexPlaylistPath = path.join(recordedDir, 'index.m3u8');

                response.fileCheck = {
                    directoryExists: fs.existsSync(recordedDir),
                    masterPlaylistExists: fs.existsSync(masterPlaylistPath),
                    indexPlaylistExists: fs.existsSync(indexPlaylistPath)
                };

                // Auto-fix missing files
                if (response.fileCheck.directoryExists) {
                    // Get variant directories
                    const dirs = fs.readdirSync(recordedDir, { withFileTypes: true })
                        .filter(dirent => dirent.isDirectory())
                        .map(dirent => dirent.name);

                    response.fileCheck.variantDirectories = dirs;

                    // Check for variant playlists
                    response.fileCheck.variantPlaylists = {};
                    for (const dir of dirs) {
                        const variantPlaylist = path.join(recordedDir, dir, 'index.m3u8');
                        response.fileCheck.variantPlaylists[dir] = fs.existsSync(variantPlaylist);
                    }

                    // Auto-fix missing master playlist
                    if (!response.fileCheck.masterPlaylistExists && dirs.length > 0) {
                        console.log(`Creating missing master playlist for stream: ${stream.streamKey}`);
                        await createMasterPlaylist(recordedDir, dirs);
                        response.fileCheck.masterPlaylistExists = true;
                        response.fileCheck.autoFixed = response.fileCheck.autoFixed || [];
                        response.fileCheck.autoFixed.push('master.m3u8');
                    }

                    // Auto-fix missing index playlist (redirect to master)
                    if (!response.fileCheck.indexPlaylistExists) {
                        console.log(`Creating missing index playlist for stream: ${stream.streamKey}`);
                        await createIndexPlaylist(recordedDir);
                        response.fileCheck.indexPlaylistExists = true;
                        response.fileCheck.autoFixed = response.fileCheck.autoFixed || [];
                        response.fileCheck.autoFixed.push('index.m3u8');
                    }

                    // Auto-fix missing variant playlists
                    for (const dir of dirs) {
                        if (!response.fileCheck.variantPlaylists[dir]) {
                            console.log(`Creating missing variant playlist for ${stream.streamKey}/${dir}`);
                            await createVariantPlaylist(recordedDir, dir);
                            response.fileCheck.variantPlaylists[dir] = true;
                            response.fileCheck.autoFixed = response.fileCheck.autoFixed || [];
                            response.fileCheck.autoFixed.push(`${dir}/index.m3u8`);
                        }
                    }
                }
            } catch (error) {
                console.error(`Error checking/fixing file existence: ${error.message}`);
                response.fileCheck = { error: error.message };
            }
        }

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Recorded stream status retrieved successfully",
            data: response
        });
    } catch (error) {
        console.error("Error getting recorded stream status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get recorded stream status",
            error: error.message
        });
    }
};

/**
 * Get all recorded streams
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with recorded streams
 */
const getAllRecordedStreams = async (req, res) => {
    try {
        // Get query parameters for pagination
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const skip = (page - 1) * limit;

        // Find all recorded streams that are ready
        const query = {
            isRecorded: true,
            processingStatus: 'ready'
        };

        // Add category filter if provided
        if (req.query.category) {
            query.caption = req.query.category;
        }

        // Add user filter if provided
        if (req.query.userId) {
            query.user = req.query.userId;
        }

        // Count total matching streams
        const total = await Stream.countDocuments(query);

        // Get streams with pagination
        const streams = await Stream.find(query)
            .populate({
                path: 'user',
                select: 'username email profilePicture'
            })
            .populate({
                path: 'caption',
                select: 'name isActive'
            })
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit);

        // Get server hostname from config
        const mediaServerHost = config.mediaServer.host;
        const httpPort = config.mediaServer.http.port;
        const staticFilePort = 8589; // Static file server port for recorded videos

        // Format response
        const formattedStreams = streams.map(stream => {
            const streamObj = stream.toObject();

            // Ensure playback URLs are available
            const playbackUrls = stream.playbackUrls || {
                hls: `http://${mediaServerHost}:8589/recorded/${stream.streamKey}/index.m3u8`,
                dash: `http://${mediaServerHost}:8589/recorded/${stream.streamKey}/index.mpd`
            };

            // Add adaptive bitrate info if enabled
            let adaptiveBitrateInfo = null;
            if (config.mediaServer.trans.adaptiveBitrate.enabled) {
                adaptiveBitrateInfo = {
                    masterPlaylist: `http://${mediaServerHost}:8589/recorded/${stream.streamKey}/master.m3u8`,
                    variants: config.mediaServer.trans.adaptiveBitrate.variantsConfig.map(variant => ({
                        name: variant.name,
                        resolution: `${variant.width}x${variant.height}`,
                        bitrate: variant.bitrate,
                        url: `http://${mediaServerHost}:8589/recorded/${stream.streamKey}/${variant.name}/index.m3u8`
                    }))
                };
            }

            return {
                ...streamObj,
                playbackUrls,
                adaptiveBitrate: config.mediaServer.trans.adaptiveBitrate.enabled,
                adaptiveBitrateInfo
            };
        });

        return res.status(200).json({
            status: 200,
            success: true,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
            message: formattedStreams.length > 0 ? "Recorded streams retrieved successfully" : "No recorded streams found",
            data: formattedStreams
        });
    } catch (error) {
        console.error("Error getting recorded streams:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get recorded streams",
            error: error.message
        });
    }
};

/**
 * Get transcoding job status
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with transcoding status
 */
const getTranscodingStatus = async (req, res) => {
    try {
        const recordedTranscoding = require('../../utils/recorded-transcoding');

        // Get all jobs
        const jobs = recordedTranscoding.getAllJobs();

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Transcoding status retrieved successfully",
            data: {
                jobs,
                activeCount: jobs.filter(job => job.status === 'running').length,
                completedCount: jobs.filter(job => job.status === 'completed').length,
                failedCount: jobs.filter(job => job.status === 'failed').length
            }
        });
    } catch (error) {
        console.error("Error getting transcoding status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get transcoding status",
            error: error.message
        });
    }
};

/**
 * Fix stream symlinks for existing streams
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with fix status
 */
const fixStreamSymlinks = async (req, res) => {
    try {
        const { streamId } = req.params;

        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }

        // Find the stream
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }

        // Verify this is a recorded stream
        if (!stream.isRecorded) {
            return res.status(400).json({
                status: 400,
                message: "This is not a recorded stream"
            });
        }

        // Create symlinks
        await createVariantSymlinks(stream.streamKey);

        // Check if symlinks were created
        const mediaRoot = config.mediaServer.http.mediaroot;
        const recordedDir = path.join(mediaRoot, 'recorded', stream.streamKey);
        const variantMap = {
            '0': '720p',
            '1': '480p',
            '2': '360p'
        };

        const symlinkStatus = {};
        for (const [numDir, namedDir] of Object.entries(variantMap)) {
            const namedDirPath = path.join(recordedDir, namedDir);
            const namedIndexPath = path.join(namedDirPath, 'index.m3u8');
            symlinkStatus[namedDir] = fs.existsSync(namedIndexPath);
        }

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Stream symlinks fixed successfully",
            data: {
                streamId: stream._id,
                streamKey: stream.streamKey,
                symlinkStatus
            }
        });
    } catch (error) {
        console.error("Error fixing stream symlinks:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to fix stream symlinks",
            error: error.message
        });
    }
};

/**
 * Fix symlinks for all recorded streams
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with fix status
 */
const fixAllStreamSymlinks = async (req, res) => {
    try {
        // Find all recorded streams that are ready
        const streams = await Stream.find({
            isRecorded: true,
            processingStatus: 'ready'
        });

        if (streams.length === 0) {
            return res.status(404).json({
                status: 404,
                message: "No recorded streams found"
            });
        }

        // Process each stream
        const results = [];
        for (const stream of streams) {
            try {
                await createVariantSymlinks(stream.streamKey);

                // Check if symlinks were created
                const mediaRoot = config.mediaServer.http.mediaroot;
                const recordedDir = path.join(mediaRoot, 'recorded', stream.streamKey);
                const variantMap = {
                    '0': '720p',
                    '1': '480p',
                    '2': '360p'
                };

                const symlinkStatus = {};
                for (const [numDir, namedDir] of Object.entries(variantMap)) {
                    const namedDirPath = path.join(recordedDir, namedDir);
                    const namedIndexPath = path.join(namedDirPath, 'index.m3u8');
                    symlinkStatus[namedDir] = fs.existsSync(namedIndexPath);
                }

                results.push({
                    streamId: stream._id,
                    streamKey: stream.streamKey,
                    title: stream.title,
                    success: true,
                    symlinkStatus
                });
            } catch (error) {
                results.push({
                    streamId: stream._id,
                    streamKey: stream.streamKey,
                    title: stream.title,
                    success: false,
                    error: error.message
                });
            }
        }

        return res.status(200).json({
            status: 200,
            success: true,
            message: `Fixed symlinks for ${results.filter(r => r.success).length}/${streams.length} streams`,
            data: {
                totalStreams: streams.length,
                successCount: results.filter(r => r.success).length,
                failureCount: results.filter(r => !r.success).length,
                results
            }
        });
    } catch (error) {
        console.error("Error fixing all stream symlinks:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to fix stream symlinks",
            error: error.message
        });
    }
};

/**
 * Create master playlist for recorded stream
 * @param {String} recordedDir - Directory path for recorded stream
 * @param {Array} variantDirs - Array of variant directory names
 */
async function createMasterPlaylist(recordedDir, variantDirs) {
    try {
        // Map directory names to resolutions and bandwidths
        const dirToResolution = {
            '0': { resolution: '1280x720', bandwidth: 2500000, name: '720p' },
            '1': { resolution: '854x480', bandwidth: 1000000, name: '480p' },
            '2': { resolution: '640x360', bandwidth: 500000, name: '360p' },
            '720p': { resolution: '1280x720', bandwidth: 2500000, name: '720p' },
            '480p': { resolution: '854x480', bandwidth: 1000000, name: '480p' },
            '360p': { resolution: '640x360', bandwidth: 500000, name: '360p' }
        };

        // Generate master playlist
        let masterPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n';

        // Sort variant directories by quality (highest first)
        variantDirs.sort((a, b) => {
            const aInfo = dirToResolution[a];
            const bInfo = dirToResolution[b];
            return (bInfo?.bandwidth || 0) - (aInfo?.bandwidth || 0);
        });

        // Add each variant to the master playlist
        variantDirs.forEach(dir => {
            const info = dirToResolution[dir] || {
                resolution: '1280x720',
                bandwidth: 2500000,
                name: dir
            };

            masterPlaylist += `#EXT-X-STREAM-INF:BANDWIDTH=${info.bandwidth},RESOLUTION=${info.resolution},NAME="${info.name}"\n`;
            masterPlaylist += `${dir}/index.m3u8\n`;
        });

        // Save master playlist
        const masterPlaylistPath = path.join(recordedDir, 'master.m3u8');
        await fs.promises.writeFile(masterPlaylistPath, masterPlaylist);
        console.log(`Created master playlist: ${masterPlaylistPath}`);

    } catch (error) {
        console.error(`Error creating master playlist: ${error.message}`);
        throw error;
    }
}

/**
 * Create index playlist (redirect to master)
 * @param {String} recordedDir - Directory path for recorded stream
 */
async function createIndexPlaylist(recordedDir) {
    try {
        // Create a redirect playlist that points to master.m3u8
        const redirectPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:PROGRAM-ID=1\nmaster.m3u8\n';

        const indexPlaylistPath = path.join(recordedDir, 'index.m3u8');
        await fs.promises.writeFile(indexPlaylistPath, redirectPlaylist);
        console.log(`Created index playlist: ${indexPlaylistPath}`);

    } catch (error) {
        console.error(`Error creating index playlist: ${error.message}`);
        throw error;
    }
}

/**
 * Create variant playlist from segment files
 * @param {String} recordedDir - Directory path for recorded stream
 * @param {String} variantDir - Variant directory name
 */
async function createVariantPlaylist(recordedDir, variantDir) {
    try {
        const variantPath = path.join(recordedDir, variantDir);

        // Check if variant directory exists
        if (!fs.existsSync(variantPath)) {
            console.log(`Variant directory does not exist: ${variantPath}`);
            return;
        }

        // Get segment files
        const files = await fs.promises.readdir(variantPath);
        const segmentFiles = files.filter(file => file.endsWith('.ts'));

        if (segmentFiles.length === 0) {
            console.log(`No segment files found in ${variantPath}, creating empty playlist`);
            // Create empty playlist
            const emptyPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-ENDLIST\n';
            const playlistPath = path.join(variantPath, 'index.m3u8');
            await fs.promises.writeFile(playlistPath, emptyPlaylist);
            return;
        }

        // Sort segment files by number
        segmentFiles.sort((a, b) => {
            const numA = parseInt(a.match(/(\d+)\.ts$/)?.[1] || '0');
            const numB = parseInt(b.match(/(\d+)\.ts$/)?.[1] || '0');
            return numA - numB;
        });

        // Generate playlist from segments
        let playlist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-INDEPENDENT-SEGMENTS\n';

        segmentFiles.forEach(file => {
            playlist += '#EXTINF:2.0,\n';
            playlist += `${file}\n`;
        });

        playlist += '#EXT-X-ENDLIST\n';

        // Save playlist
        const playlistPath = path.join(variantPath, 'index.m3u8');
        await fs.promises.writeFile(playlistPath, playlist);
        console.log(`Created variant playlist: ${playlistPath} with ${segmentFiles.length} segments`);

    } catch (error) {
        console.error(`Error creating variant playlist for ${variantDir}: ${error.message}`);
        throw error;
    }
}

/**
 * Fix missing playlists for a recorded stream
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with fix status
 */
const fixMissingPlaylists = async (req, res) => {
    try {
        const { streamId } = req.params;

        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }

        // Find the stream
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }

        // Verify this is a recorded stream
        if (!stream.isRecorded) {
            return res.status(400).json({
                status: 400,
                message: "This is not a recorded stream"
            });
        }

        const mediaRoot = config.mediaServer.http.mediaroot;
        const recordedDir = path.join(mediaRoot, 'recorded', stream.streamKey);

        if (!fs.existsSync(recordedDir)) {
            return res.status(404).json({
                status: 404,
                message: "Recorded stream directory not found"
            });
        }

        const fixedFiles = [];

        // Get variant directories
        const dirs = fs.readdirSync(recordedDir, { withFileTypes: true })
            .filter(dirent => dirent.isDirectory())
            .map(dirent => dirent.name);

        // Fix master playlist
        const masterPlaylistPath = path.join(recordedDir, 'master.m3u8');
        if (!fs.existsSync(masterPlaylistPath) && dirs.length > 0) {
            await createMasterPlaylist(recordedDir, dirs);
            fixedFiles.push('master.m3u8');
        }

        // Fix index playlist
        const indexPlaylistPath = path.join(recordedDir, 'index.m3u8');
        if (!fs.existsSync(indexPlaylistPath)) {
            await createIndexPlaylist(recordedDir);
            fixedFiles.push('index.m3u8');
        }

        // Fix variant playlists
        for (const dir of dirs) {
            const variantPlaylist = path.join(recordedDir, dir, 'index.m3u8');
            if (!fs.existsSync(variantPlaylist)) {
                await createVariantPlaylist(recordedDir, dir);
                fixedFiles.push(`${dir}/index.m3u8`);
            }
        }

        // Update stream status to ready if it was failed
        if (stream.processingStatus === 'failed' && fixedFiles.length > 0) {
            stream.processingStatus = 'ready';
            await stream.save();
        }

        return res.status(200).json({
            status: 200,
            success: true,
            message: fixedFiles.length > 0 ? "Missing playlists fixed successfully" : "No missing playlists found",
            data: {
                streamId: stream._id,
                streamKey: stream.streamKey,
                fixedFiles,
                processingStatus: stream.processingStatus
            }
        });

    } catch (error) {
        console.error("Error fixing missing playlists:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to fix missing playlists",
            error: error.message
        });
    }
};

/**
 * Generate S3-based playback URLs for recorded videos
 * @param {String} streamKey - Stream key
 * @returns {Object} - Playback URLs object
 */
// function generateRecordedVideoPlaybackUrls(streamKey) {
//     const config = require('../../config');

//     if (config.aws.s3.uploadEnabled) {
//         // Use S3 URLs for recorded videos
//         const bucketName = config.aws.s3.bucket;
//         const region = config.aws.s3.credentials.region;
//         const s3BaseUrl = `https://${bucketName}.s3.${region}.amazonaws.com`;

//         // Check if CloudFront is enabled
//         if (config.aws.cloudfront.enabled && config.aws.cloudfront.distributionId) {
//             const cloudfrontDomain = `https://${config.aws.cloudfront.distributionId}.cloudfront.net`;
//             return {
//                 hls: `${cloudfrontDomain}/recorded/${streamKey}/index.m3u8`,
//                 dash: `${cloudfrontDomain}/recorded/${streamKey}/index.mpd`
//             };
//         } else {
//             return {
//                 hls: `${s3BaseUrl}/recorded/${streamKey}/index.m3u8`,
//                 dash: `${s3BaseUrl}/recorded/${streamKey}/index.mpd`
//             };
//         }
//     } else {
//         // Fallback to local server URLs
//         const mediaServerHost = config.mediaServer.host;
//         const staticFilePort = 8589;
//         return {
//             hls: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/index.m3u8`,
//             dash: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/index.mpd`
//         };
//     }
// }

function generateRecordedVideoPlaybackUrls(streamKey) {
    return PlaybackUrlGenerator.generateRecordedVideoPlaybackUrls(streamKey);
}

// generateRecordedStreamKey is already defined above using StreamKeyGenerator


/**
 * Generate S3-based variant playback URL
 * @param {String} streamKey - Stream key
 * @param {String} variantName - Variant directory name
 * @returns {String} - Variant playback URL
 */
function generateVariantPlaybackUrl(streamKey, variantName) {
    const config = require('../../config');

    if (config.aws.s3.uploadEnabled) {
        // Use S3 URLs for recorded videos
        const bucketName = config.aws.s3.bucket;
        const region = config.aws.s3.credentials.region;
        const s3BaseUrl = `https://${bucketName}.s3.${region}.amazonaws.com`;

        // Check if CloudFront is enabled
        if (config.aws.cloudfront.enabled && config.aws.cloudfront.distributionId) {
            const cloudfrontDomain = `https://${config.aws.cloudfront.distributionId}.cloudfront.net`;
            return `${cloudfrontDomain}/recorded/${streamKey}/${variantName}/index.m3u8`;
        } else {
            return `${s3BaseUrl}/recorded/${streamKey}/${variantName}/index.m3u8`;
        }
    } else {
        // Fallback to local server URLs
        const mediaServerHost = config.mediaServer.host;
        const staticFilePort = 8589;
        return `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/${variantName}/index.m3u8`;
    }
}

/**
 * Upload recorded video files to S3
 * @param {String} streamKey - Stream key
 * @param {String} outputDir - Output directory containing the files
 */
async function uploadRecordedVideoToS3(streamKey, outputDir) {
    try {
        const config = require('../../config');

        // Check if S3 upload is enabled
        if (!config.aws.s3.uploadEnabled) {
            console.log('S3 upload is disabled, skipping upload for recorded video');
            return;
        }

        const { uploadToS3 } = require('../../utils/s3-uploader');
        const fs = require('fs');
        const path = require('path');

        console.log(`Starting S3 upload for recorded video: ${streamKey}`);

        // Function to upload files recursively
        const uploadDirectory = async (dirPath, s3Prefix) => {
            const files = fs.readdirSync(dirPath);

            for (const file of files) {
                const filePath = path.join(dirPath, file);
                const stats = fs.statSync(filePath);

                if (stats.isDirectory()) {
                    // Recursively upload subdirectory
                    await uploadDirectory(filePath, `${s3Prefix}/${file}`);
                } else if (file.endsWith('.m3u8') || file.endsWith('.ts')) {
                    // Upload video files
                    const s3Key = `${s3Prefix}/${file}`;

                    try {
                        await uploadToS3(filePath, s3Key);
                        console.log(`Uploaded to S3: ${s3Key}`);
                    } catch (uploadError) {
                        console.error(`Failed to upload ${filePath} to S3:`, uploadError);
                    }
                }
            }
        };

        // Upload all files in the recorded video directory
        const s3Prefix = `recorded/${streamKey}`;
        await uploadDirectory(outputDir, s3Prefix);

        console.log(`S3 upload completed for recorded video: ${streamKey}`);

    } catch (error) {
        console.error(`Error uploading recorded video to S3: ${error.message}`);
    }
}

module.exports = {
    createRecordedStream,
    uploadVideoFile,
    getRecordedStreamStatus,
    getAllRecordedStreams,
    getTranscodingStatus,
    fixStreamSymlinks,
    fixAllStreamSymlinks,
    fixMissingPlaylists,
    processVideoWithScheduling, // NEW: Enhanced processing
    scheduleStreamActivation, // NEW: Scheduling system
    activateScheduledStream, // NEW: Stream activation
    endScheduledStream, // NEW: Stream ending
    getVideoDurationFFprobe, // NEW: Duration detection
    generateRecordedVideoPlaybackUrls,
     generateRecordedStreamKey // NEW
};
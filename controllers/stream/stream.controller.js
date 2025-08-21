const mongoose = require("mongoose");
const User = require("../../Models/auth/user/user.model");
const Category = require("../../Models/category/category.model");
const Stream = require("../../Models/stream/stream.model");
const Favourite = require("../../Models/stream/favourite.model");
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../../config');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const {
  generateStreamKey,
  ensureStreamKey,
  generatePlaybackUrls,
  generateAuthenticatedRtmpUrl,
  generateBuiltInAuthParams
} = require('../../utils/stream-utils');

// Track if media server is running
let mediaServerProcess = null;
let mediaServerRunning = false;

/**
 * Helper function to format duration in seconds to human readable format
 * @param {number} seconds - Duration in seconds
 * @returns {string} Formatted duration (e.g., "1h 23m 45s")
 */
const formatDuration = (seconds) => {
    if (!seconds || seconds <= 0) return "0s";

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainingSeconds = Math.floor(seconds % 60);

    let formatted = "";
    if (hours > 0) formatted += `${hours}h `;
    if (minutes > 0) formatted += `${minutes}m `;
    if (remainingSeconds > 0 || formatted === "") `formatted += ${remainingSeconds}s`;

    return formatted.trim();
};

/**
 * Check if the media server is running by attempting to connect to its HTTP port
 * @returns {Promise<boolean>} - True if server is running, false otherwise
 */
async function isMediaServerRunning() {
    return new Promise((resolve) => {
        // Try a simple TCP connection to check if the port is open
        const socket = new net.Socket();
        
        const onError = () => {
            socket.destroy();
            resolve(false);
        };
        
        socket.setTimeout(1000);
        socket.on('error', onError);
        socket.on('timeout', onError);
        
        socket.connect(config.mediaServer.rtmp.port, config.mediaServer.host, () => {
            socket.destroy();
            resolve(true);
        });
    });
}

/**
 * Start the media server if it's not already running
 * @returns {Promise<boolean>} - True if server was started or already running
 */
async function ensureMediaServerRunning() {
    // First check if server is already running
    const isRunning = await isMediaServerRunning();
    if (isRunning) {
        console.log('Media server is already running');
        mediaServerRunning = true;
        return true;
    }
    
    // If we already have a process reference, don't start another one
    if (mediaServerProcess) {
        console.log('Media server process exists but not responding');
        
        // Try to terminate the existing process if it's stuck
        try {
            console.log('Attempting to terminate stuck media server process');
            mediaServerProcess.kill('SIGTERM');
            
            // Wait a moment for the process to terminate
            await new Promise(resolve => setTimeout(resolve, 2000));
            
            // Check if it's still running
            if (await isMediaServerRunning()) {
                console.log('Media server is now responding after termination attempt');
                mediaServerRunning = true;
                return true;
            }
            
            // Reset the process reference if it's terminated
            mediaServerProcess = null;
        } catch (error) {
            console.error(`Error terminating media server process: ${error.message}`);
            // Continue with starting a new process
        }
    }
    
    console.log('Starting media server...');
    
    return new Promise((resolve) => {
        // Start the media server with explicit port configuration
        const env = {
            ...process.env,
            RTMP_PORT: config.mediaServer.rtmp.port.toString(),
            HTTP_PORT: config.mediaServer.http.port.toString()
        };
        
        // Start the media server
        mediaServerProcess = spawn('node', ['media-server.js'], {
            detached: false, // Keep process attached to parent
            stdio: ['ignore', 'pipe', 'pipe'],
            env: env // Pass environment variables with explicit ports
        });
        
        // Log output
        if (mediaServerProcess.stdout) {
            mediaServerProcess.stdout.on('data', (data) => {
                console.log(`Media Server: ${data.toString().trim()}`);
            });
        }
        
        if (mediaServerProcess.stderr) {
            mediaServerProcess.stderr.on('data', (data) => {
                console.error(`Media Server Error: ${data.toString().trim()}`);
            });
        }
        
        // Handle process exit
        mediaServerProcess.on('close', (code) => {
            console.log(`Media server process exited with code ${code}`);
            mediaServerProcess = null;
            mediaServerRunning = false;
        });
        
        // Wait for server to start
        console.log(`Waiting for media server to start (RTMP port: ${config.mediaServer.rtmp.port})...`);
        
        let attempts = 0;
        const maxAttempts = 30; // More attempts, more time to start
        const checkInterval = setInterval(async () => {
            attempts++;
            const running = await isMediaServerRunning();
            
            if (running) {
                clearInterval(checkInterval);
                mediaServerRunning = true;
                console.log('Media server started successfully');
                resolve(true);
            } else if (attempts >= maxAttempts) {
                clearInterval(checkInterval);
                console.error(`Failed to start media server after ${maxAttempts} attempts`);
                resolve(false);
            } else if (attempts % 5 === 0) {
                console.log(`Still waiting for media server to start (attempt ${attempts}/${maxAttempts})...`);
            }
        }, 2000); // Check every 2 seconds
    });
}

// generateStreamKey function moved to utils/stream-utils.js for consistency

const goingToStream = async (req, res) => {
    try {
        const { title, caption, time, date, streamImage } = req.body;
        
        if (!title || !caption || !time || !date) {
            return res.status(400).json({ 
                status: 400, 
                message: "All fields are required" 
            });
        }

        const user = await User.findById(req.user._id).select("-password -originalPassword");
        if (!user) {
            return res.status(401).json({ 
                status: 401, 
                message: "User not found" 
            });
        }
        
        // Check if user is a stream creator before proceeding
        if (!user.isStreamCreator) {
            return res.status(403).json({
                status: 403,
                message: "You must be a stream creator to perform this action. Please update your stream creator status first."
            });
        }

        // Handle both single category ID and array of category IDs
        const categoryIds = Array.isArray(caption) ? caption : [caption];
        
        // Validate all category IDs
        for (const categoryId of categoryIds) {
            if (!mongoose.Types.ObjectId.isValid(categoryId)) {
                return res.status(400).json({
                    status: 400,
                    message: `Invalid category ID format: ${categoryId}`
                });
            }
            
            // Check if category exists and is active
            const category = await Category.findById(categoryId);
            if (!category) {
                return res.status(404).json({
                    status: 404,
                    message: `Category not found: ${categoryId}`
                });
            }

            if (!category.isActive) {
                return res.status(400).json({
                    status: 400,
                    message: `Category is not active: ${categoryId}`
                });
            }
        }

        // Parse and format date (dd/mm/yy)
        let formattedDate;
        // try {
        //     // Parse input date string
        //     const dateParts = date.split('/');
        //     if (dateParts.length === 3) {
        //         const day = parseInt(dateParts[0], 10);
        //         const month = parseInt(dateParts[1], 10) - 1; // Months are 0-indexed in JavaScript
        //         const year = parseInt(20`${dateParts[2]}`, 10); // Assuming yy format, converting to 20yy
        //         formattedDate = new Date(year, month, day);
        //     } else {
        //         // If date format is not dd/mm/yy, try to parse as ISO
        //         formattedDate = new Date(date);
        //     }

        //     if (isNaN(formattedDate.getTime())) {
        //         throw new Error("Invalid date format");
        //     }
        // } catch (error) {
        //     return res.status(400).json({
        //         status: 400,
        //         message: "Invalid date format. Please provide date in dd/mm/yy format"
        //     });
        // }

try {
    const dateParts = date.split('/');
    if (dateParts.length === 3) {
        const day = parseInt(dateParts[0], 10);
        const month = parseInt(dateParts[1], 10) - 1;
        let year;
        
        // Handle 2-digit year format
        if (dateParts[2].length === 2) {
            // For years 20-99, assume 2000s (2020-2099)
            year = parseInt(`20${dateParts[2]}`, 10);
        } else if (dateParts[2].length === 4) {
            // Handle full year format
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
    return res.status(400).json({
        status: 400,
        message: "Invalid date format. Please provide date in dd/mm/yy or dd/mm/yyyy format"
    });
}

        // Parse and format time (12-hour format)
        let formattedTime;
        try {
            // Check if time is in 12-hour format (e.g., "03:30 PM")
            const timeRegex = /^(0?[1-9]|1[0-2]):([0-5][0-9])\s?(AM|PM)$/i;
            const match = time.match(timeRegex);
            
            if (match) {
                const hours = parseInt(match[1], 10);
                const minutes = parseInt(match[2], 10);
                const period = match[3].toUpperCase();
                
                // Convert to 24-hour format for storage
                let hour24 = hours;
                if (period === 'PM' && hours < 12) hour24 += 12;
                if (period === 'AM' && hours === 12) hour24 = 0;
                
                // Create date object with time
                formattedTime = new Date();
                formattedTime.setHours(hour24, minutes, 0, 0);
            } else {
                // Try to parse as a date string
                formattedTime = new Date(time);
                
                if (isNaN(formattedTime.getTime())) {
                    throw new Error("Invalid time format");
                }
            }
        } catch (error) {
            return res.status(400).json({
                status: 400,
                message: "Invalid time format. Please provide time in 12-hour format (e.g., 03:30 PM)"
            });
        }

        // Check if date is in the past
        const currentDate = new Date();
        currentDate.setHours(0, 0, 0, 0); // Set to beginning of day for date comparison
        
        if (formattedDate < currentDate) {
            return res.status(400).json({
                status: 400,
                message: "Stream date cannot be in the past"
            });
        }
        
        // Check if time is in the past for today's date
        const now = new Date();
        const combinedDateTime = new Date(
            formattedDate.getFullYear(),
            formattedDate.getMonth(),
            formattedDate.getDate(),
            formattedTime.getHours(),
            formattedTime.getMinutes(),
            0
        );
        
        if (combinedDateTime < now) {
            return res.status(400).json({
                status: 400,
                message: "Stream time cannot be in the past"
            });
        }

        // Generate a unique stream key
        const streamKey = generateStreamKey(user._id.toString());
        
        // Construct the streaming URLs
        const rtmpPort = config.mediaServer.rtmp.port;
        const httpPort = config.mediaServer.http.port;
        const mediaServerHost = config.mediaServer.host;
        const rtmpUrl = `rtmp://${mediaServerHost}:${rtmpPort}/live`;
        
        // Prepare playback URLs
        const playbackUrls = {
            rtmp: `rtmp://${mediaServerHost}:${rtmpPort}/live/${streamKey}`,
            hls: `http://${mediaServerHost}:${httpPort}/live/${streamKey}/index.m3u8`,
            flv: `http://${mediaServerHost}:${httpPort}/live/${streamKey}.flv`,
            dash: `http://${mediaServerHost}:${httpPort}/live/${streamKey}/index.mpd`
        };

        // Always create a new stream entry (allowing multiple streams per user)
        const stream = new Stream({
            user: user._id,
            title,
            caption: categoryIds,
            date: formattedDate,
            time: formattedTime,
            streamKey,
            streamStatus: 'scheduled',
            rtmpUrl: rtmpUrl,
            playbackUrls,
            streamImage: streamImage || null // Add streamImage field, defaulting to null if not provided
        });
        
        await stream.save();

        // Fetch created stream with populated data
        const createdStream = await Stream.findById(stream._id)
            .populate({
                path: "caption",
                select: "name isActive"
            })
            .populate({
                path: "user",
                select: "-password -originalPassword"
            });

        return res.status(201).json({ 
            status: 201, 
            success: true,
            message: "Stream created successfully", 
            data: {
                ...createdStream.toObject(),
                streamingCredentials: {
                    rtmpUrl: `rtmp://${mediaServerHost}:${rtmpPort}/live/${streamKey}`,
                    streamKey,
                    playbackUrls
                }
            }
        });
    } catch (error) {
        console.error("Error creating stream:", error);
        return res.status(500).json({ 
            status: 500, 
            message: "Failed to create stream", 
            error: error.message 
        });
    }
}

const getStreamsByUser = async (req, res) => {
    try {
        const userId = req.params.userId || req.user._id;
        const { includeRecorded = 'true', streamType, includeDeleted = 'false' } = req.query;

        // Validate userId
        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid user ID format"
            });
        }

        // Build filter for user streams
        const filter = { user: userId };

        // Exclude soft-deleted streams unless explicitly requested (for profile access)
        if (includeDeleted !== 'true') {
            filter.isDeleted = { $ne: true };
        }

        // Filter by stream type if provided
        if (streamType) {
            if (!['live', 'recorded', 'scheduled'].includes(streamType)) {
                return res.status(400).json({
                    status: 400,
                    message: "Invalid streamType filter. Valid values: live, recorded, scheduled"
                });
            }

            if (streamType === 'recorded') {
                filter.isRecorded = true;
            } else if (streamType === 'live') {
                filter.streamStatus = 'live';
                filter.isRecorded = { $ne: true };
            } else if (streamType === 'scheduled') {
                filter.streamStatus = 'scheduled';
                filter.isRecorded = { $ne: true };
            }
        }

        // If includeRecorded is false, exclude recorded streams
        if (includeRecorded === 'false') {
            filter.isRecorded = { $ne: true };
        }

        // Find all streams by user with filters
        const streams = await Stream.find(filter)
            .populate({
                path: "caption",
                select: "name isActive"
            })
            .populate({
                path: "user",
                select: "username email isStreamCreator profilePicture"
            })
            .sort({ createdAt: -1 }); // Sort by creation date descending (newest first)
            
        // Convert to objects and add enhanced stream information
        const streamObjects = await Promise.all(streams.map(async (stream) => {
            const streamObj = stream.toObject();

            // Fetch the complete user data again to ensure we have the profilePicture
            if (streamObj.user && streamObj.user._id) {
                try {
                    const fullUser = await User.findById(streamObj.user._id)
                        .select('username email isStreamCreator profilePicture');

                    if (fullUser) {
                        streamObj.user = fullUser;
                    }
                } catch (userError) {
                    console.error(`Error fetching full user data: ${userError.message}`);
                }
            }

            // Add enhanced stream type information
            if (streamObj.isRecorded) {
                streamObj.streamType = 'recorded';
                streamObj.isAvailableForPlayback = !!(streamObj.videoFile || streamObj.playbackUrls);
                streamObj.processingStatus = streamObj.processingStatus || 'ready';

                // Add variant URLs for recorded streams
                const PlaybackUrlGenerator = require('../../utils/playback-url-generator');
                if (streamObj.processingStatus === 'ready') {
                    streamObj.variantUrls = PlaybackUrlGenerator.generateVariantUrls(streamObj.streamKey, streamObj.processingStatus);
                }

                // Add formatted duration for recorded streams
                if (streamObj.duration) {
                    streamObj.formattedDuration = formatDuration(streamObj.duration);
                }
            } else if (streamObj.streamStatus === 'live') {
                streamObj.streamType = 'live';
                streamObj.isAvailableForPlayback = true;
            } else {
                streamObj.streamType = 'scheduled';
                streamObj.isAvailableForPlayback = false;
            }

            return streamObj;
        }));
            
        // Separate streams by type for better response info
        const liveStreams = streamObjects.filter(s => s.streamType === 'live');
        const recordedStreams = streamObjects.filter(s => s.streamType === 'recorded');
        const scheduledStreams = streamObjects.filter(s => s.streamType === 'scheduled');

        return res.status(200).json({
            status: 200,
            success: true,
            total: streamObjects.length,
            counts: {
                live: liveStreams.length,
                recorded: recordedStreams.length,
                scheduled: scheduledStreams.length
            },
            message: `User streams retrieved successfully (${liveStreams.length} live, ${recordedStreams.length} recorded, ${scheduledStreams.length} scheduled)`,
            data: streamObjects
        });
    } catch (error) {
        console.error("Error retrieving streams:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve streams",
            error: error.message
        });
    }
}

const getStreamsByCategory = async (req, res) => {
    try {
        const { categoryId } = req.params;
        const { includeRecorded = 'true' } = req.query; // Default to include recorded streams

        // Validate categoryId
        if (!mongoose.Types.ObjectId.isValid(categoryId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid category ID format"
            });
        }

        // Check if category exists
        const category = await Category.findById(categoryId);
        if (!category) {
            return res.status(404).json({
                status: 404,
                message: "Category not found"
            });
        }

        // Build filter for streams
        const streamFilter = {
            caption: categoryId,
            isDeleted: { $ne: true } // Exclude soft-deleted streams
        };

        // If includeRecorded is false, exclude recorded streams
        if (includeRecorded === 'false') {
            streamFilter.isRecorded = { $ne: true };
        }

        // Find all streams that have this category in their caption array
        const streams = await Stream.find(streamFilter)
            .populate({
                path: "caption",
                select: "name isActive"
            })
            .populate({
                path: "user",
                select: "username email isStreamCreator profilePicture"
            })
            .sort({ createdAt: -1 }); // Sort by creation date descending (newest first)
            
        // Check if user is authenticated
        if (req.user) {
            const currentUserId = req.user._id;
            
            // Convert streams to plain objects and add additional properties
            const streamsWithFavoriteStatus = await Promise.all(
                streams.map(async (stream) => {
                    const streamObj = stream.toObject();

                    // Find if the current user has favorited this stream
                    const favourite = await Favourite.findOne({
                        whoGaveFavourite: currentUserId,
                        stream: stream._id,
                        isFavourite: true
                    });

                    // Add isFavourite property
                    streamObj.isFavourite = !!favourite;

                    // Get total favorite count for this stream
                    const favoriteCount = await Favourite.countDocuments({
                        stream: stream._id,
                        isFavourite: true
                    });

                    // Add favoriteCount property
                    streamObj.favoriteCount = favoriteCount;

                    // Fetch the complete user data again to ensure we have the profilePicture
                    if (streamObj.user && streamObj.user._id) {
                        try {
                            const fullUser = await User.findById(streamObj.user._id)
                                .select('username email isStreamCreator profilePicture');

                            if (fullUser) {
                                streamObj.user = fullUser;
                            }
                        } catch (userError) {
                            console.error(`Error fetching full user data: ${userError.message}`);
                        }
                    }

                    // Add recorded stream specific information
                    if (streamObj.isRecorded) {
                        streamObj.streamType = 'recorded';
                        streamObj.isAvailableForPlayback = !!(streamObj.videoFile || streamObj.playbackUrls);

                        // Add processing status for recorded streams
                        streamObj.processingStatus = streamObj.processingStatus || 'ready';

                        // Add variant URLs for recorded streams
                        const PlaybackUrlGenerator = require('../../utils/playback-url-generator');
                        if (streamObj.processingStatus === 'ready') {
                            streamObj.variantUrls = PlaybackUrlGenerator.generateVariantUrls(streamObj.streamKey, streamObj.processingStatus);
                        }

                        // Add duration if available
                        if (streamObj.duration) {
                            streamObj.formattedDuration = formatDuration(streamObj.duration);
                        }
                    } else {
                        streamObj.streamType = streamObj.streamStatus === 'live' ? 'live' : 'scheduled';
                        streamObj.isAvailableForPlayback = streamObj.streamStatus === 'live';
                    }

                    return streamObj;
                })
            );
            
            // Separate live, recorded, and scheduled streams for better response info
            const liveStreams = streamsWithFavoriteStatus.filter(s => s.streamType === 'live');
            const recordedStreams = streamsWithFavoriteStatus.filter(s => s.streamType === 'recorded');
            const scheduledStreams = streamsWithFavoriteStatus.filter(s => s.streamType === 'scheduled');

            return res.status(200).json({
                status: 200,
                success: true,
                total: streamsWithFavoriteStatus.length,
                counts: {
                    live: liveStreams.length,
                    recorded: recordedStreams.length,
                    scheduled: scheduledStreams.length
                },
                message: `Streams for category '${category.name}' retrieved successfully (${liveStreams.length} live, ${recordedStreams.length} recorded, ${scheduledStreams.length} scheduled)`,
                data: streamsWithFavoriteStatus
            });
        } else {
            // For unauthenticated users, still provide favorite counts and stream info
            const streamsWithFavoriteCounts = await Promise.all(
                streams.map(async (stream) => {
                    const streamObj = stream.toObject();

                    // Get total favorite count for this stream
                    const favoriteCount = await Favourite.countDocuments({
                        stream: stream._id,
                        isFavourite: true
                    });
                    
                    // Add favoriteCount property
                    streamObj.favoriteCount = favoriteCount;

                    // Fetch the complete user data again to ensure we have the profilePicture
                    if (streamObj.user && streamObj.user._id) {
                        try {
                            const fullUser = await User.findById(streamObj.user._id)
                                .select('username email isStreamCreator profilePicture');

                            if (fullUser) {
                                streamObj.user = fullUser;
                            }
                        } catch (userError) {
                            console.error(`Error fetching full user data: ${userError.message}`);
                        }
                    }

                    // Add recorded stream specific information
                    if (streamObj.isRecorded) {
                        streamObj.streamType = 'recorded';
                        streamObj.isAvailableForPlayback = !!(streamObj.videoFile || streamObj.playbackUrls);
                        streamObj.processingStatus = streamObj.processingStatus || 'ready';

                        if (streamObj.duration) {
                            streamObj.formattedDuration = formatDuration(streamObj.duration);
                        }
                    } else {
                        streamObj.streamType = streamObj.streamStatus === 'live' ? 'live' : 'scheduled';
                        streamObj.isAvailableForPlayback = streamObj.streamStatus === 'live';
                    }

                    return streamObj;
                })
            );
            
            // Separate live, recorded, and scheduled streams for better response info
            const liveStreams = streamsWithFavoriteCounts.filter(s => s.streamType === 'live');
            const recordedStreams = streamsWithFavoriteCounts.filter(s => s.streamType === 'recorded');
            const scheduledStreams = streamsWithFavoriteCounts.filter(s => s.streamType === 'scheduled');

            return res.status(200).json({
                status: 200,
                success: true,
                total: streamsWithFavoriteCounts.length,
                counts: {
                    live: liveStreams.length,
                    recorded: recordedStreams.length,
                    scheduled: scheduledStreams.length
                },
                message: `Streams for category '${category.name}' retrieved successfully (${liveStreams.length} live, ${recordedStreams.length} recorded, ${scheduledStreams.length} scheduled)`,
                data: streamsWithFavoriteCounts
            });
        }
    } catch (error) {
        console.error("Error retrieving streams by category:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve streams by category",
            error: error.message
        });
    }
}

const getAllStreams = async (req, res) => {
    try {
        // Get query parameters for filtering
        const { status, category, includeRecorded = 'true', streamType } = req.query;

        // Build filter based on query parameters
        const filter = {
            isDeleted: { $ne: true } // Exclude soft-deleted streams
        };

        // Filter by status if provided
        if (status) {
            if (!['scheduled', 'live', 'ended', 'cancelled'].includes(status)) {
                return res.status(400).json({
                    status: 400,
                    message: "Invalid status filter. Valid values: scheduled, live, ended, cancelled"
                });
            }
            filter.streamStatus = status;
        }

        // Filter by stream type if provided
        if (streamType) {
            if (!['live', 'recorded', 'scheduled'].includes(streamType)) {
                return res.status(400).json({
                    status: 400,
                    message: "Invalid streamType filter. Valid values: live, recorded, scheduled"
                });
            }

            if (streamType === 'recorded') {
                filter.isRecorded = true;
            } else if (streamType === 'live') {
                filter.streamStatus = 'live';
                filter.isRecorded = { $ne: true };
            } else if (streamType === 'scheduled') {
                filter.streamStatus = 'scheduled';
                filter.isRecorded = { $ne: true };
            }
        }

        // If includeRecorded is false, exclude recorded streams
        if (includeRecorded === 'false') {
            filter.isRecorded = { $ne: true };
        }

        // Filter by category if provided
        if (category && mongoose.Types.ObjectId.isValid(category)) {
            filter.caption = { $in: [category] };
        }
        
        // Find all streams with filters
        const streams = await Stream.find(filter)
            .populate({
                path: "user",
                select: "username email profilePicture isStreamCreator"
            })
            .populate({
                path: "caption",
                select: "name isActive"
            })
            .sort({ createdAt: -1 }); // Most recently created first
        
        // If filtering for live streams, verify they are actually live
        if (status === 'live') {
            const mediaRoot = config.mediaServer.http.mediaroot;
            const hlsDir = path.join(mediaRoot, 'live');
            
            // For each stream, check if it's actually live
            for (const stream of streams) {
                const streamHlsDir = path.join(hlsDir, stream.streamKey);
                const isActuallyLive = fs.existsSync(streamHlsDir) && 
                    fs.existsSync(path.join(streamHlsDir, 'index.m3u8'));
                
                // If not actually live, update the status and soft delete
                if (!isActuallyLive && stream.streamStatus === 'live') {
                    stream.streamStatus = 'ended';
                    stream.isDeleted = true;
                    stream.deletedAt = new Date();
                    await stream.save();
                }
            }
            
            // Filter out streams that were just updated to 'ended'
            const liveStreams = streams.filter(stream => stream.streamStatus === 'live');
            
            // Format live streams with proper user data and stream type info
            const actuallyLiveStreams = await Promise.all(liveStreams.map(async stream => {
                const streamObj = stream.toObject();

                // Fetch the complete user data to ensure we have the profilePicture
                if (streamObj.user && streamObj.user._id) {
                    try {
                        const fullUser = await User.findById(streamObj.user._id)
                            .select('username email isStreamCreator profilePicture');

                        if (fullUser) {
                            streamObj.user = fullUser.toObject();
                        }
                    } catch (userError) {
                        console.error(`Error fetching full user data: ${userError.message}`);
                    }
                }

                // Add stream type information
                streamObj.streamType = 'live';
                streamObj.isAvailableForPlayback = true;

                return streamObj;
            }));
            
            return res.status(200).json({
                status: 200,
                success: true,
                total: actuallyLiveStreams.length,
                message: "Live streams retrieved successfully",
                data: actuallyLiveStreams
            });
        }
        
        // Format response to include playback URLs and enhanced stream information
        const mediaServerHost = config.mediaServer.host;
        const PlaybackUrlGenerator = require('../../utils/playback-url-generator');
        const formattedStreams = await Promise.all(streams.map(async stream => {
            const httpPort = config.mediaServer.http.port;
            const rtmpPort = config.mediaServer.rtmp.port;
            const streamObj = stream.toObject();

            // Determine playback URLs based on stream type
            let playbackUrls = null;
            if (stream.streamStatus === 'live') {
                playbackUrls = stream.playbackUrls || {
                    rtmp: `rtmp://${mediaServerHost}:${rtmpPort}/live/${stream.streamKey}`,
                    hls: `http://${mediaServerHost}:${httpPort}/live/${stream.streamKey}/index.m3u8`,
                    flv: `http://${mediaServerHost}:${httpPort}/live/${stream.streamKey}.flv`,
                    dash: `http://${mediaServerHost}:${httpPort}/live/${stream.streamKey}/index.mpd`
                };
            } else if (stream.isRecorded && stream.playbackUrls) {
                // For recorded streams, use stored playback URLs
                playbackUrls = stream.playbackUrls;
            }

            // Fetch the complete user data again to ensure we have the profilePicture
            if (streamObj.user && streamObj.user._id) {
                try {
                    const fullUser = await User.findById(streamObj.user._id)
                        .select('username email isStreamCreator profilePicture');

                    if (fullUser) {
                        streamObj.user = fullUser;
                    }
                } catch (userError) {
                    console.error(`Error fetching full user data: ${userError.message}`);
                }
            }

            // Add enhanced stream type information
            let streamType, isAvailableForPlayback;
            if (streamObj.isRecorded) {
                streamType = 'recorded';
                isAvailableForPlayback = !!(streamObj.videoFile || playbackUrls);
            } else if (streamObj.streamStatus === 'live') {
                streamType = 'live';
                isAvailableForPlayback = true;
            } else {
                streamType = 'scheduled';
                isAvailableForPlayback = false;
            }

            // Add variant URLs for recorded streams
            let variantUrls = null;
            if (streamObj.isRecorded && streamObj.processingStatus === 'ready') {
                variantUrls = PlaybackUrlGenerator.generateVariantUrls(streamObj.streamKey, streamObj.processingStatus);
            }

            return {
                ...streamObj,
                playbackUrls,
                variantUrls,
                streamType,
                isAvailableForPlayback,
                processingStatus: streamObj.isRecorded ? (streamObj.processingStatus || 'ready') : undefined,
                formattedDuration: streamObj.duration ? formatDuration(streamObj.duration) : undefined
            };
        }));
        
        // Separate streams by type for better response info
        const liveStreams = formattedStreams.filter(s => s.streamType === 'live');
        const recordedStreams = formattedStreams.filter(s => s.streamType === 'recorded');
        const scheduledStreams = formattedStreams.filter(s => s.streamType === 'scheduled');

        return res.status(200).json({
            status: 200,
            success: true,
            total: formattedStreams.length,
            counts: {
                live: liveStreams.length,
                recorded: recordedStreams.length,
                scheduled: scheduledStreams.length
            },
            message: `Streams retrieved successfully (${liveStreams.length} live, ${recordedStreams.length} recorded, ${scheduledStreams.length} scheduled)`,
            data: formattedStreams
        });
    } catch (error) {
        console.error("Error retrieving streams:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve streams",
            error: error.message
        });
    }
};

const deleteStream = async (req, res) => {
    try {
        const { streamId } = req.params;
        
        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }
        
        // Find stream and check if user owns it
        const stream = await Stream.findById(streamId);
        
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }
        
        // Check if the current user owns this stream
        if (stream.user.toString() !== req.user._id.toString()) {
            return res.status(403).json({
                status: 403,
                message: "You are not authorized to delete this stream"
            });
        }
        
        // Delete the stream
        await Stream.findByIdAndDelete(streamId);
        
        return res.status(200).json({
            status: 200,
            message: "Stream deleted successfully"
        });
    } catch (error) {
        console.error("Error deleting stream:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to delete stream",
            error: error.message
        });
    }
}

/**
 * Toggle stream delete status (soft delete/restore)
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with toggle status
 */
const toggleStreamDelete = async (req, res) => {
    try {
        const { streamId } = req.params;
        const userId = req.user._id;

        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }

        // Find the stream (including soft-deleted ones)
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }

        // Check if the user owns this stream
        if (stream.user.toString() !== userId.toString()) {
            return res.status(403).json({
                status: 403,
                message: "You can only modify your own streams"
            });
        }

        // Toggle the delete status
        const wasDeleted = stream.isDeleted;
        stream.isDeleted = !stream.isDeleted;

        if (stream.isDeleted) {
            // Setting as deleted
            stream.deletedAt = new Date();
        } else {
            // Restoring from deleted
            stream.deletedAt = null;
        }

        await stream.save();

        const action = stream.isDeleted ? 'deleted' : 'restored';
        const message = stream.isDeleted
            ? 'Stream deleted successfully (hidden from public listings)'
            : 'Stream restored successfully (visible in public listings)';

        return res.status(200).json({
            status: 200,
            success: true,
            message: message,
            data: {
                streamId: stream._id,
                streamKey: stream.streamKey,
                title: stream.title,
                isDeleted: stream.isDeleted,
                deletedAt: stream.deletedAt,
                action: action,
                previousState: wasDeleted ? 'deleted' : 'active'
            }
        });

    } catch (error) {
        console.error("Error toggling stream delete status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to toggle stream delete status",
            error: error.message
        });
    }
};

/**
 * Start a stream - updates stream status and returns streaming credentials
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with streaming credentials
 */
const startStream = async (req, res) => {
    try {
        const { streamId } = req.params;
        const userId = req.user._id;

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

        // Verify ownership
        if (stream.user.toString() !== userId.toString()) {
            return res.status(403).json({
                status: 403,
                message: "You are not authorized to start this stream"
            });
        }

        // Check if user is a stream creator
        const user = await User.findById(userId);
        if (!user || !user.isStreamCreator) {
            return res.status(403).json({
                status: 403,
                message: "You must be a stream creator to start a stream"
            });
        }

        // Ensure media server is running
        const serverStarted = await ensureMediaServerRunning();
        if (!serverStarted) {
            return res.status(500).json({
                status: 500,
                message: "Failed to start media server. Please try again or contact support."
            });
        }

        // Ensure stream has a stream key using shared utility (consistent with /api/v1/stream/token)
        const streamKey = await ensureStreamKey(stream, userId);
        console.log(`Stream key for stream ID ${streamId}: ${streamKey}`);
        
        // Generate playback URLs using shared utility
        const playbackUrls = generatePlaybackUrls(streamKey);

        // Base RTMP URL - this is what OBS needs to connect to
        const rtmpPort = config.mediaServer.rtmp.port;
        const mediaServerHost = config.mediaServer.host;
        const rtmpUrl = `rtmp://${mediaServerHost}:${rtmpPort}/live`;

        // Update stream with URLs and status
        stream.rtmpUrl = rtmpUrl;
        stream.playbackUrls = playbackUrls;
        stream.streamStatus = 'live'; // Mark as live

        // Save the updated stream to the database
        await stream.save();

        // Verify stream key was saved correctly
        const savedStream = await Stream.findById(streamId);
        console.log(`Verification - Stream key in database: ${savedStream.streamKey}`);

        // Verify the stream exists in database with this key
        const streamByKey = await Stream.findOne({ streamKey: streamKey });
        if (!streamByKey) {
            console.error(`CRITICAL ERROR: Stream with key ${streamKey} not found after save!`);
        } else {
            console.log(`Stream with key ${streamKey} verified in database, ID: ${streamByKey._id}`);
        }

        // Generate NodeMediaServer built-in auth parameters (consistent with /api/v1/stream/token)
        const expiresInSeconds = 4 * 60 * 60; // 4 hours
        const authParams = generateBuiltInAuthParams(streamKey, expiresInSeconds);

        // Store auth parameters in stream for consistency
        stream.currentAuthSign = authParams.sign;
        stream.currentAuthExpire = new Date(authParams.expire * 1000);

        // Build authenticated RTMP URL using built-in auth
        const authenticatedRtmpUrl = generateAuthenticatedRtmpUrl(streamKey, expiresInSeconds);

        // Log the streaming credentials for debugging
        console.log(`Stream started - RTMP URL: ${rtmpUrl}, Stream Key: ${streamKey}`);
        console.log(`Authenticated RTMP URL: ${authenticatedRtmpUrl}`);
        console.log(`Built-in auth parameters generated - Sign: ${authParams.sign.substring(0, 8)}..., Expire: ${authParams.expire}`);

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Stream started successfully",
            data: {
                stream: {
                    id: stream._id,
                    title: stream.title,
                    status: stream.streamStatus
                },
                streamingCredentials: {
                    rtmpUrl: rtmpUrl,
                    streamKey: streamKey,
                    sign: authParams.sign,
                    expire: authParams.expire,
                    expiresAt: new Date(authParams.expire * 1000),
                    authenticatedRtmpUrl: authenticatedRtmpUrl,
                    playbackUrls,
                    authType: 'built-in'
                }
            }
        });
    } catch (error) {
        console.error("Error starting stream:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to start stream",
            error: error.message
        });
    }
};

/**
 * Stop a stream - updates stream status
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with updated stream status
 */
const stopStream = async (req, res) => {
    try {
        const { streamId } = req.params;
        const userId = req.user._id;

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

        // Verify ownership
        if (stream.user.toString() !== userId.toString()) {
            return res.status(403).json({
                status: 403,
                message: "You are not authorized to stop this stream"
            });
        }

        // Update stream status and soft delete
        stream.streamStatus = 'ended';
        stream.isDeleted = true;
        stream.deletedAt = new Date();
        await stream.save();

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Stream stopped successfully",
            data: {
                id: stream._id,
                title: stream.title,
                status: stream.streamStatus
            }
        });
    } catch (error) {
        console.error("Error stopping stream:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to stop stream",
            error: error.message
        });
    }
};


// Add these helper functions at the top of the file
const preprocess = (users) => {
  return users.map(u => ({
    ...u.toObject(), // Convert mongoose doc to plain object
    _lowerName: u.username.toLowerCase(),
    _tokens: u.username.toLowerCase().split(/\s+/)
  }));
};

const levenshtein = (a, b, maxDistance = 2) => {
  if (Math.abs(a.length - b.length) > maxDistance) return Infinity;

  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i, tmp;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1]
        ? prev
        : Math.min(prev, dp[j - 1], dp[j]) + 1;
      prev = tmp;
    }
  }
  return dp[b.length];
};

const flexibleSearch = (users, query, maxDistance = 2) => {
  if (!query) return users;

  const q = query.toLowerCase();

  return users.filter(user => {
    const name = user._lowerName;

    // Fast path: exact includes or startsWith
    if (name.includes(q) || name.startsWith(q)) return true;

    // Fuzzy path: check tokens
    return user._tokens.some(word => levenshtein(word, q, maxDistance) <= maxDistance);
  });
};

// Updated getStreamsByUsername function
const getStreamsByUsername = async (req, res) => {
    try {
        const { username } = req.query;

        if (!username) {
            return res.status(400).json({ 
                success: false, 
                message: 'Username is required in query parameters' 
            });
        }

        // Find all users first
        const allUsers = await User.find({}, 'username profilePicture');
        
        // Preprocess users for fuzzy search
        const processedUsers = preprocess(allUsers);
        
        // Perform fuzzy search
        const matchedUsers = flexibleSearch(processedUsers, username);

        if (!matchedUsers.length) {
            return res.status(404).json({
                success: false,
                message: 'No matching users found'
            });
        }

        // Get user IDs from matched users
        const userIds = matchedUsers.map(user => user._id);

        // Find streams for matched users
        const streams = await Stream.find({ 
            user: { $in: userIds },
            isDeleted: { $ne: true } // Exclude deleted streams
        })
        .populate('user', 'username profilePicture')
        .populate('caption', 'name') // Add category information
        .sort({ createdAt: -1 });

        const PlaybackUrlGenerator = require('../../utils/playback-url-generator');

        // Group streams by user with enhanced stream information
        const streamsByUser = matchedUsers.map(user => {
            const userStreams = streams.filter(stream => 
                stream.user._id.toString() === user._id.toString()
            );

            // Process each stream to add necessary information
            const processedStreams = userStreams.map(stream => {
                const streamObj = stream.toObject();

                // Add stream type and playback availability
                if (streamObj.isRecorded) {
                    streamObj.streamType = 'recorded';
                    streamObj.isAvailableForPlayback = !!(streamObj.videoFile || streamObj.playbackUrls);
                    streamObj.processingStatus = streamObj.processingStatus || 'ready';

                    // Add variant URLs for recorded streams
                    if (streamObj.processingStatus === 'ready') {
                        streamObj.variantUrls = PlaybackUrlGenerator.generateVariantUrls(
                            streamObj.streamKey, 
                            streamObj.processingStatus
                        );
                        
                        // Add quality variants
                        streamObj.variants = {
                            high: {
                                quality: '720p',
                                bitrate: '2000k',
                                url: streamObj.variantUrls?.['720p']
                            },
                            medium: {
                                quality: '480p',
                                bitrate: '1000k',
                                url: streamObj.variantUrls?.['480p']
                            },
                            low: {
                                quality: '360p',
                                bitrate: '500k',
                                url: streamObj.variantUrls?.['360p']
                            }
                        };
                    }

                    // Add duration if available
                    if (streamObj.duration) {
                        streamObj.formattedDuration = formatDuration(streamObj.duration);
                    }
                } else if (streamObj.streamStatus === 'live') {
                    streamObj.streamType = 'live';
                    streamObj.isAvailableForPlayback = true;
                } else {
                    streamObj.streamType = 'scheduled';
                    streamObj.isAvailableForPlayback = false;
                }

                return streamObj;
            });

            return {
                user: {
                    _id: user._id,
                    username: user.username,
                    profilePicture: user.profilePicture
                },
                streams: processedStreams,
                matchScore: levenshtein(user._lowerName, username.toLowerCase())
            };
        }).sort((a, b) => a.matchScore - b.matchScore);

        // Count streams by type
        const allStreams = streamsByUser.flatMap(user => user.streams);
        const liveStreams = allStreams.filter(s => s.streamType === 'live');
        const recordedStreams = allStreams.filter(s => s.streamType === 'recorded');
        const scheduledStreams = allStreams.filter(s => s.streamType === 'scheduled');

        return res.status(200).json({
            success: true,
            data: streamsByUser,
            message: `Found streams for ${matchedUsers.length} matching users`,
            totalStreams: allStreams.length,
            counts: {
                live: liveStreams.length,
                recorded: recordedStreams.length,
                scheduled: scheduledStreams.length
            }
        });

    } catch (error) {
        console.error('Error in fetching streams by username:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error',
            error: error.message
        });
    }
};


module.exports = {
    goingToStream,
    getStreamsByUser,
    getStreamsByCategory,
    getAllStreams,
    deleteStream,
    toggleStreamDelete,
    startStream,
    stopStream,
    getStreamsByUsername
}
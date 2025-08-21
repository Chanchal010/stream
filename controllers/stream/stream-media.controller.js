const User = require("../../Models/auth/user/user.model");
const Stream = require("../../Models/stream/stream.model");
const TimeAwareLiveManager = require('../../utils/time-aware-live-manager');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const config = require('../../config'); // Import centralized configuration
const transcodingManager = require('../../utils/transcoding-manager');
const { generateStreamKey } = require('../../utils/stream-utils');

// generateStreamKey function moved to utils/stream-utils.js for consistency

/**
 * Generate RTMP URL and stream key for a user
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with RTMP details
 */
const getRtmpCredentials = async (req, res) => {
  try {
    const userId = req.user._id;
    
    // Check if user exists and is a stream creator
    const user = await User.findById(userId).select("-password -originalPassword");
    if (!user) {
      return res.status(401).json({
        status: 401,
        message: "User not found"
      });
    }
    
    if (!user.isStreamCreator) {
      return res.status(403).json({
        status: 403,
        message: "You must be a stream creator to get streaming credentials"
      });
    }
    
    // Generate or retrieve existing stream key
    let streamKey;
    
    // Check if user already has a stream key in the database
    const existingStream = await Stream.findOne({ 
      user: userId,
      streamKey: { $exists: true, $ne: null }
    });
    
    if (existingStream && existingStream.streamKey) {
      streamKey = existingStream.streamKey;
    } else {
      // Generate new stream key
      streamKey = generateStreamKey(userId.toString());
      
      // Save stream key to database (can be updated to associate with specific stream)
      // For simplicity, updating the most recent stream entry
      const latestStream = await Stream.findOne({ user: userId }).sort({ createdAt: -1 });
      
      if (latestStream) {
        latestStream.streamKey = streamKey;
        await latestStream.save();
      }
    }
    
    // Construct RTMP URL from config
    const rtmpPort = config.mediaServer.rtmp.port;
    const httpPort = config.mediaServer.http.port;
    const mediaServerHost = config.mediaServer.host;
    const rtmpServerUrl = `rtmp://${mediaServerHost}:${rtmpPort}/live`;
    
    // Prepare playback URLs based on whether adaptive bitrate is enabled
    const playbackUrls = {
      rtmp: `rtmp://${mediaServerHost}:${rtmpPort}/live/${streamKey}`,
      flv: `http://${mediaServerHost}:${httpPort}/live/${streamKey}.flv`,
    };
    
    if (config.mediaServer.trans.adaptiveBitrate.enabled) {
      // Include master playlist for adaptive bitrate streaming
      playbackUrls.hls = {
        master: `http://${mediaServerHost}:${httpPort}/live/${streamKey}/master.m3u8`,
        variants: config.mediaServer.trans.adaptiveBitrate.variantsConfig.map(variant => ({
          name: variant.name,
          resolution: `${variant.width}x${variant.height}`,
          bitrate: variant.bitrate,
          url: `http://${mediaServerHost}:${httpPort}/live/${streamKey}/${variant.name}/index.m3u8`
        }))
      };
    } else {
      // Simple HLS URL
      playbackUrls.hls = `http://${mediaServerHost}:${httpPort}/live/${streamKey}/index.m3u8`;
      playbackUrls.dash = `http://${mediaServerHost}:${httpPort}/live/${streamKey}/index.mpd`;
    }
    
    // Return credentials
    return res.status(200).json({
      status: 200,
      success: true,
      message: "Stream credentials generated successfully",
      data: {
        rtmpUrl: rtmpServerUrl,
        streamKey: streamKey,
        playbackUrls: playbackUrls,
        adaptiveBitrate: config.mediaServer.trans.adaptiveBitrate.enabled
      }
    });
    
  } catch (error) {
    console.error("Error generating RTMP credentials:", error);
    return res.status(500).json({
      status: 500,
      message: "Failed to generate streaming credentials",
      error: error.message
    });
  }
};

/**
 * Get stream status (live or offline)
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with stream status
 */
const getStreamStatus = async (req, res) => {
  try {
    const { streamKey } = req.params;
    
    if (!streamKey) {
      return res.status(400).json({
        status: 400,
        message: "Stream key is required"
      });
    }
    
    // Find the stream in the database
    const stream = await Stream.findOne({ streamKey });
    if (!stream) {
      return res.status(404).json({
        status: 404,
        message: "Stream not found"
      });
    }
    
    // Enhanced live stream detection for RTMP-based time-aware streaming
    let isLive = false;
    let adaptiveBitrateInfo = null;

    // Priority 1: Check if this is a time-aware live stream (RTMP-based)
    const isTimeAwareLive = TimeAwareLiveManager.isStreamLive(stream._id.toString());

    if (isTimeAwareLive) {
      // This is an active RTMP-based time-aware live stream
      isLive = true;
      console.log(`📺 Time-aware live stream detected: ${streamKey}`);
    } else {
      // Priority 2: Check traditional live streaming (direct RTMP push)
      // Check if the HLS segments exist in the media server
      const mediaRoot = config.mediaServer.http.mediaroot;
      const hlsDir = path.join(mediaRoot, 'live', streamKey);

      if (config.mediaServer.trans.adaptiveBitrate.enabled) {
        // Check if the master playlist exists
        const masterPlaylistPath = path.join(hlsDir, 'master.m3u8');
        isLive = fs.existsSync(masterPlaylistPath);

        // If live, check if transcoding is active
        if (isLive) {
          isLive = transcodingManager.isTranscoding(streamKey);

          // Get info about available variants
          adaptiveBitrateInfo = {
            masterPlaylist: `http://${mediaServerHost}:${config.mediaServer.http.port}/live/${streamKey}/master.m3u8`,
            variants: config.mediaServer.trans.adaptiveBitrate.variantsConfig.map(variant => ({
              name: variant.name,
              resolution: `${variant.width}x${variant.height}`,
              bitrate: variant.bitrate,
              url: `http://${mediaServerHost}:${config.mediaServer.http.port}/live/${streamKey}/${variant.name}/index.m3u8`
            }))
          };
        }
      } else {
        // Check for standard HLS
        isLive = fs.existsSync(hlsDir) && fs.existsSync(path.join(hlsDir, 'index.m3u8'));
      }
    }

    // Priority 3: Check database status for recorded live streams
    if (!isLive && stream.isLive && stream.streamStatus === 'live') {
      // This might be a recorded live stream that's marked as live in database
      isLive = true;
      console.log(`📺 Database-marked live stream detected: ${streamKey}`);
    }

    // Update database status based on actual live status
    if (isLive && stream.streamStatus !== 'live') {
      await Stream.findByIdAndUpdate(stream._id, {
        streamStatus: 'live',
        isLive: true
      });
      console.log(`✅ Updated stream status to live: ${streamKey}`);
    }

    // If the stream is not live but still marked as live in the database, update it
    if (!isLive && stream.streamStatus === 'live' && !isTimeAwareLive) {
      await Stream.findByIdAndUpdate(stream._id, {
        streamStatus: 'ended',
        isLive: false,
        streamEndTime: new Date(),
        isDeleted: true,
        deletedAt: new Date()
      });
      console.log(`🔴 Updated stream status to ended: ${streamKey}`);
    }
    
    const mediaServerHost = config.mediaServer.host;
    
    // Get time-aware live information if stream is live
    let liveInfo = null;
    if (stream.isLive && stream.streamStatus === 'live') {
      liveInfo = await TimeAwareLiveManager.getCurrentPosition(stream._id);
    }

    return res.status(200).json({
      status: 200,
      success: true,
      data: {
        streamKey,
        streamTitle: stream.title,
        streamCreator: stream.user,
        isLive: stream.isLive || stream.streamStatus === 'live',
        streamStatus: stream.streamStatus,
        liveStartTime: stream.liveStartTime,
        liveEndTime: stream.liveEndTime,
        duration: stream.duration,
        liveInfo: liveInfo,
        adaptiveBitrate: config.mediaServer.trans.adaptiveBitrate.enabled,
        adaptiveBitrateInfo: adaptiveBitrateInfo,
        playbackUrls: stream.playbackUrls || {
          hls: `http://${mediaServerHost}:${config.mediaServer.http.port}/live/${streamKey}/index.m3u8`,
          rtmp: `rtmp://${mediaServerHost}:${config.mediaServer.rtmp.port}/live/${streamKey}`,
          flv: `http://${mediaServerHost}:${config.mediaServer.http.port}/live/${streamKey}.flv`,
          dash: `http://${mediaServerHost}:${config.mediaServer.http.port}/live/${streamKey}/index.mpd`
        }
      }
    });
    
  } catch (error) {
    console.error("Error checking stream status:", error);
    return res.status(500).json({
      status: 500,
      message: "Failed to check stream status",
      error: error.message
    });
  }
};

/**
 * Get available streams (live)
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with live streams
 */
// const getLiveStreams = async (req, res) => {
//   try {
//     // Get all streams that are marked as live in the database (excluding soft-deleted)
//     const liveStreamsFromDB = await Stream.find({
//       streamStatus: 'live',
//       isDeleted: { $ne: true }
//     })
//       .populate({
//         path: 'user',
//         select: 'username email profilePicture'
//       })
//       .populate({
//         path: 'caption',
//         select: 'name isActive'
//       });

//     // Filter out recorded streams from live streams list if they're not explicitly requested
//     const liveStreamsList = req.query.includeRecorded === 'true' 
//       ? liveStreamsFromDB 
//       : liveStreamsFromDB.filter(stream => !stream.isRecorded);

//     // Get all directories in the HLS directory to verify actual live streams
//     const mediaRoot = config.mediaServer.http.mediaroot;
//     const hlsDir = path.join(mediaRoot, 'live');
//     const httpPort = config.mediaServer.http.port;
//     const rtmpPort = config.mediaServer.rtmp.port;
    
//     // Create hlsDir if it doesn't exist
//     if (!fs.existsSync(hlsDir)) {
//       fs.mkdirSync(hlsDir, { recursive: true });
//       return res.status(200).json({
//         status: 200,
//         success: true,
//         message: "No live streams found",
//         data: []
//       });
//     }
    
//     const streamDirs = fs.readdirSync(hlsDir, { withFileTypes: true })
//       .filter(dirent => dirent.isDirectory())
//       .map(dirent => dirent.name);
    
//     // Determine physically live streams based on whether adaptive bitrate is enabled
//     let physicallyLiveStreams;
    
//     if (config.mediaServer.trans.adaptiveBitrate.enabled) {
//       // Check for master playlist in each directory
//       physicallyLiveStreams = streamDirs.filter(dir => 
//         fs.existsSync(path.join(hlsDir, dir, 'master.m3u8'))
//       );
//     } else {
//       // Check for standard HLS playlist
//       physicallyLiveStreams = streamDirs.filter(dir => 
//         fs.existsSync(path.join(hlsDir, dir, 'index.m3u8'))
//       );
//     }
    
//     // Create a set of physically live stream keys for quick lookup
//     const physicallyLiveStreamKeys = new Set(physicallyLiveStreams);
    
//     // Filter database streams to only include those that are actually live
//     const actualLiveStreams = liveStreamsFromDB.filter(stream => 
//       physicallyLiveStreamKeys.has(stream.streamKey)
//     );
    
//     // For streams that are marked as live in DB but not physically live, update them
//     const streamsToUpdate = liveStreamsFromDB.filter(stream => 
//       !physicallyLiveStreamKeys.has(stream.streamKey)
//     );
    
//     if (streamsToUpdate.length > 0) {
//       // Update these streams to 'ended' status and soft delete
//       await Promise.all(streamsToUpdate.map(async (stream) => {
//         stream.streamStatus = 'ended';
//         stream.isDeleted = true;
//         stream.deletedAt = new Date();
//         await stream.save();
//       }));
//     }
    
//     // For streams that are physically live but not in our DB results, find and update them
//     const missingStreamKeys = [...physicallyLiveStreamKeys].filter(
//       key => !liveStreamsFromDB.some(stream => stream.streamKey === key)
//     );
    
//     if (missingStreamKeys.length > 0) {
//       // Find these streams in the database and update them
//       await Promise.all(missingStreamKeys.map(async (streamKey) => {
//         const stream = await Stream.findOne({ streamKey });
//         if (stream) {
//           stream.streamStatus = 'live';
//           await stream.save();
//           // Add to the actualLiveStreams array after populating
//           const updatedStream = await Stream.findById(stream._id)
//             .populate({
//               path: 'user',
//               select: 'username email profilePicture'
//             })
//             .populate({
//               path: 'caption',
//               select: 'name isActive'
//             });
//           actualLiveStreams.push(updatedStream);
//         }
//       }));
//     }
    
//     // Format the response data
//     const mediaServerHost = config.mediaServer.host;
//     const formattedStreams = actualLiveStreams.map(stream => {
//       // Ensure playback URLs are available
//       const playbackUrls = stream.playbackUrls || {
//         hls: `http://${mediaServerHost}:${httpPort}/live/${stream.streamKey}/index.m3u8`,
//         rtmp: `rtmp://${mediaServerHost}:${rtmpPort}/live/${stream.streamKey}`,
//         flv: `http://${mediaServerHost}:${httpPort}/live/${stream.streamKey}.flv`,
//         dash: `http://${mediaServerHost}:${httpPort}/live/${stream.streamKey}/index.mpd`
//       };
      
//       // Add adaptive bitrate info if enabled
//       let adaptiveBitrateInfo = null;
//       if (config.mediaServer.trans.adaptiveBitrate.enabled) {
//         adaptiveBitrateInfo = {
//           masterPlaylist: `http://${mediaServerHost}:${httpPort}/live/${stream.streamKey}/master.m3u8`,
//           variants: config.mediaServer.trans.adaptiveBitrate.variantsConfig.map(variant => ({
//             name: variant.name,
//             resolution: `${variant.width}x${variant.height}`,
//             bitrate: variant.bitrate,
//             url: `http://${mediaServerHost}:${httpPort}/live/${stream.streamKey}/${variant.name}/index.m3u8`
//           }))
//         };
//       }
      
//       return {
//         id: stream._id,
//         title: stream.title,
//         streamKey: stream.streamKey,
//         user: stream.user,
//         categories: stream.caption,
//         playbackUrls,
//         adaptiveBitrate: config.mediaServer.trans.adaptiveBitrate.enabled,
//         adaptiveBitrateInfo,
//         isRecorded: stream.isRecorded || false,
//         createdAt: stream.createdAt
//       };
//     });
    
//     return res.status(200).json({
//       status: 200,
//       success: true,
//       total: formattedStreams.length,
//       message: formattedStreams.length > 0 ? "Live streams retrieved successfully" : "No live streams found",
//       data: formattedStreams
//     });
    
//   } catch (error) {
//     console.error("Error retrieving live streams:", error);
//     return res.status(500).json({
//       status: 500,
//       message: "Failed to retrieve live streams",
//       error: error.message
//     });
//   }
// };

const getLiveStreams = async (req, res) => {
    try {
        const now = new Date();

        // Get all live streams (including simulated recorded streams)
        const liveStreamsQuery = {
            streamStatus: 'live',
            isDeleted: { $ne: true }
        };

        const allLiveStreams = await Stream.find(liveStreamsQuery)
            .populate({
                path: 'user',
                select: 'username email profilePicture'
            })
            .populate({
                path: 'caption',
                select: 'name isActive'
            });

        // Use TimeAwareLiveManager for enhanced time synchronization
        console.log('🔍 Getting live streams with time-aware features...');
        const timeAwareStreams = await TimeAwareLiveManager.getLiveStreamsWithTimeInfo();

        // Merge with existing streams that might not be time-aware yet
        const formattedStreams = [];

        const PlaybackUrlGenerator = require('../../utils/playback-url-generator');

        for (const stream of allLiveStreams) {
            const streamObj = stream.toObject();

            // Check if this stream is already handled by TimeAwareLiveManager
            const timeAwareStream = timeAwareStreams.find(tas => tas._id.toString() === stream._id.toString());

            if (timeAwareStream) {
                // Use time-aware data
                formattedStreams.push(timeAwareStream);
            } else {
                // Fallback to legacy live simulation logic for backward compatibility
                if (stream.isRecorded && stream.liveSimulation && stream.liveSimulation.isActive) {
                    const elapsedSeconds = Math.floor((now.getTime() - stream.liveSimulation.startedAt.getTime()) / 1000);
                    const remainingSeconds = Math.max(0, stream.duration - elapsedSeconds);

                    // If stream has exceeded its duration, mark it for ending
                    if (remainingSeconds <= 0) {
                        await TimeAwareLiveManager.endLiveStream(stream._id);
                        continue; // Skip this stream
                    }

                    streamObj.streamProgress = {
                        elapsedSeconds,
                        remainingSeconds,
                        totalDuration: stream.duration,
                        progressPercentage: Math.min(100, (elapsedSeconds / stream.duration) * 100)
                    };

                    // CRITICAL: Late joiners start from current position
                    streamObj.currentPosition = elapsedSeconds;
                    streamObj.streamType = 'recorded_live';
                    streamObj.seekPosition = elapsedSeconds; // For HLS seeking
                }

                // Add variant URLs for recorded live streams
                if (streamObj.isRecorded && streamObj.processingStatus === 'ready') {
                    streamObj.variantUrls = PlaybackUrlGenerator.generateVariantUrls(streamObj.streamKey, streamObj.processingStatus);
                }

                formattedStreams.push(streamObj);
            }
        }

        console.log(`📊 Returning ${formattedStreams.length} live streams with time-aware features`);

        return res.status(200).json({
            status: 200,
            success: true,
            total: formattedStreams.length,
            message: "Time-aware live streams retrieved successfully",
            data: formattedStreams
        });

    } catch (error) {
        console.error("Error retrieving enhanced live streams:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve live streams",
            error: error.message
        });
    }
};



/**
 * Update stream status (live or offline)
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with updated status
 */
const updateStreamStatus = async (req, res) => {
  try {
    const { streamKey, status } = req.body;
    
    if (!streamKey || !status) {
      return res.status(400).json({
        status: 400,
        message: "Stream key and status are required"
      });
    }
    
    // Validate status
    if (!['live', 'ended'].includes(status)) {
      return res.status(400).json({
        status: 400,
        message: "Status must be 'live' or 'ended'"
      });
    }
    
    // Find the stream by key
    const stream = await Stream.findOne({ streamKey });
    if (!stream) {
      return res.status(404).json({
        status: 404,
        message: "Stream not found"
      });
    }
    
    // Update stream status in database and soft delete if ended
    stream.streamStatus = status;
    if (status === 'ended') {
      stream.isDeleted = true;
      stream.deletedAt = new Date();
    }
    await stream.save();
    
    // If status is 'live', check if HLS segments are being generated
    if (status === 'live') {
      const mediaRoot = config.mediaServer.http.mediaroot;
      const hlsDir = path.join(mediaRoot, 'live', streamKey);
      
      // Create directory if it doesn't exist
      if (!fs.existsSync(hlsDir)) {
        fs.mkdirSync(hlsDir, { recursive: true });
      }
    }
    
    // Return updated status
    return res.status(200).json({
      status: 200,
      success: true,
      message: `Stream status updated to ${status}`,
      data: {
        streamKey,
        streamStatus: status,
        updated: true
      }
    });
    
  } catch (error) {
    console.error("Error updating stream status:", error);
    return res.status(500).json({
      status: 500,
      message: "Failed to update stream status",
      error: error.message
    });
  }
};

/**
 * Get information about active transcodings
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Object} - Response with active transcodings
 */
const getActiveTranscodings = async (req, res) => {
  try {
    if (!config.mediaServer.trans.adaptiveBitrate.enabled) {
      return res.status(400).json({
        status: 400,
        message: "Adaptive bitrate transcoding is not enabled"
      });
    }
    
    const activeTranscodings = transcodingManager.getActiveTranscodings();
    
    return res.status(200).json({
      status: 200,
      success: true,
      message: "Active transcodings retrieved successfully",
      data: activeTranscodings
    });
    
  } catch (error) {
    console.error("Error getting active transcodings:", error);
    return res.status(500).json({
      status: 500,
      message: "Failed to get active transcodings",
      error: error.message
    });
  }
};

module.exports = {
  getRtmpCredentials,
  getStreamStatus,
  getLiveStreams,
  updateStreamStatus,
  getActiveTranscodings
};
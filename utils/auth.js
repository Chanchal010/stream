const jwt = require('jsonwebtoken');
const config = require('../config');
const Stream = require('../Models/stream/stream.model');
const User = require('../Models/auth/user/user.model');

/**
 * Verify JWT token for stream publishing authorization
 *
 * @param {String} token - JWT token to verify
 * @param {String} streamPath - RTMP stream path (e.g., /live/streamKey)
 * @returns {Promise<Boolean>} - Returns true if valid, false otherwise
 */
const verifyPublishToken = async (token, streamPath) => {
  if (!token) {
    console.error('No authorization token provided');
    return false;
  }

  try {
    // Extract stream key from path
    const pathParts = streamPath.split('/');
    const streamKey = pathParts[2] ? pathParts[2].split('?')[0] : null;

    if (!streamKey) {
      console.error('Invalid stream path format:', streamPath);
      return false;
    }

    // Verify the token using the configured secret
    const decoded = jwt.verify(token, config.jwt.secret);

    // Check if token has the required claims
    if (!decoded.userId || !decoded.streamKey) {
      console.error('Invalid token format: missing required claims');
      return false;
    }

    // Check if token is for the correct stream
    if (decoded.streamKey !== streamKey) {
      console.error(`Token stream key mismatch. Expected: ${streamKey}, Got: ${decoded.streamKey}`);
      return false;
    }

    // Verify the user exists and is authorized to stream
    const user = await User.findById(decoded.userId);
    if (!user) {
      console.error('User not found:', decoded.userId);
      return false;
    }

    if (!user.isStreamCreator) {
      console.error('User is not authorized to publish streams:', decoded.userId);
      return false;
    }

    // Verify the stream exists and belongs to this user
    const stream = await Stream.findOne({
      streamKey: streamKey,
      user: decoded.userId
    });

    if (!stream) {
      console.error('Stream not found or does not belong to user:', { streamKey, userId: decoded.userId });
      return false;
    }

    console.log(`Token verification successful for user ${decoded.userId}, stream ${streamKey}`);
    return true;

  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      console.error('Token has expired');
    } else if (error.name === 'JsonWebTokenError') {
      console.error('Invalid token signature');
    } else {
      console.error('Token verification error:', error.message);
    }

    return false;
  }
};

/**
 * Extract JWT token from RTMP URL query parameters
 *
 * @param {Object} args - Arguments object from Node-Media-Server
 * @returns {String|null} - Extracted token or null if not found
 */
const extractTokenFromRtmpArgs = (args) => {
  console.log('[extractTokenFromRtmpArgs] Starting token extraction...');
  console.log('[extractTokenFromRtmpArgs] Args received:', JSON.stringify(args, null, 2));

  if (!args) {
    console.log('[extractTokenFromRtmpArgs] No args provided');
    return null;
  }

  // Method 1: Check args.query.token (standard NodeMediaServer structure)
  if (args.query && args.query.token) {
    console.log('[extractTokenFromRtmpArgs] Found token in args.query.token');
    return args.query.token;
  }

  // Method 2: Check args.token directly
  if (args.token) {
    console.log('[extractTokenFromRtmpArgs] Found token in args.token');
    return args.token;
  }

  // Method 3: Parse from URL string if available
  if (args.url && typeof args.url === 'string' && args.url.includes('token=')) {
    console.log('[extractTokenFromRtmpArgs] Attempting to parse token from URL string');
    try {
      const urlParts = args.url.split('?');
      if (urlParts.length > 1) {
        const urlParams = new URLSearchParams(urlParts[1]);
        const token = urlParams.get('token');
        if (token) {
          console.log('[extractTokenFromRtmpArgs] Successfully extracted token from URL');
          return token;
        }
      }
    } catch (error) {
      console.error('[extractTokenFromRtmpArgs] Error parsing URL:', error.message);
    }
  }

  // Method 4: Check all properties of args for token-like values
  console.log('[extractTokenFromRtmpArgs] Searching all args properties for token...');
  for (const [key, value] of Object.entries(args)) {
    if (key.toLowerCase().includes('token') && typeof value === 'string' && value.length > 10) {
      console.log(`[extractTokenFromRtmpArgs] Found potential token in args.${key}`);
      return value;
    }
  }

  // Method 5: Check if args itself contains query parameters as direct properties
  if (args.token) {
    console.log('[extractTokenFromRtmpArgs] Found token as direct property');
    return args.token;
  }

  // Method 6: Check for NodeMediaServer specific parameter structures
  if (args.param && typeof args.param === 'string') {
    console.log('[extractTokenFromRtmpArgs] Checking args.param for token');
    try {
      const paramParts = args.param.split('&');
      for (const part of paramParts) {
        if (part.startsWith('token=')) {
          const token = part.substring(6); // Remove 'token='
          console.log('[extractTokenFromRtmpArgs] Found token in args.param');
          return token;
        }
      }
    } catch (error) {
      console.error('[extractTokenFromRtmpArgs] Error parsing args.param:', error.message);
    }
  }

  // Method 7: Check for any property that looks like a JWT token
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string' && value.length > 50 && value.includes('.') && value.split('.').length === 3) {
      console.log(`[extractTokenFromRtmpArgs] Found JWT-like token in args.${key}`);
      return value;
    }
  }

  console.log('[extractTokenFromRtmpArgs] No token found in any location');
  return null;
};

/**
 * Log auth failure with details for debugging
 * 
 * @param {String} streamPath - RTMP stream path
 * @param {Object} args - Arguments from Node-Media-Server
 * @param {Error} error - Error object
 */
const logAuthFailure = (streamPath, args, error) => {
  console.error(`[AUTH FAILURE] Stream: ${streamPath}`);
  console.error(`[AUTH FAILURE] Error: ${error.message}`);
  console.error(`[AUTH FAILURE] Request details:`, {
    ip: args.ip,
    query: args.query,
    time: new Date().toISOString()
  });
};

/**
 * Update stream status in database when publishing starts/stops
 * 
 * @param {String} streamKey - Stream key
 * @param {Boolean} isLive - Whether the stream is live
 */
const updateStreamStatus = async (streamKey, isLive) => {
  try {
    console.log(`Updating stream status for ${streamKey} to ${isLive ? 'live' : 'ended'}`);
    
    if (!streamKey || streamKey === 'undefined' || streamKey === 'unknown') {
      console.warn(`Invalid stream key provided to updateStreamStatus: "${streamKey}"`);
      return;
    }
    
    // First check if the stream exists with increased timeout
    const stream = await Stream.findOne({ streamKey }).maxTimeMS(30000);
    
    if (!stream) {
      console.warn(`Stream with key "${streamKey}" not found in database - cannot update status`);
      
      // Try case-insensitive search as fallback
      try {
        const caseInsensitiveStream = await Stream.findOne({
          streamKey: { $regex: new RegExp(`^${streamKey}$`, 'i') }
        }).maxTimeMS(30000);
        
        if (caseInsensitiveStream) {
          console.log(`Found stream with case-insensitive match: ${caseInsensitiveStream.streamKey}`);
          
          // Update using the exact key from the database
          const updateData = {
            streamStatus: isLive ? 'live' : 'ended',
            lastStreamTime: isLive ? new Date() : undefined,
            endTime: isLive ? undefined : new Date()
          };

          // Add soft delete fields if stream is ending
          if (!isLive) {
            updateData.isDeleted = true;
            updateData.deletedAt = new Date();
          }

          const result = await Stream.findOneAndUpdate(
            { _id: caseInsensitiveStream._id },
            updateData,
            { 
              new: true,
              maxTimeMS: 30000
            }
          );
          
          if (result) {
            console.log(`Stream ${caseInsensitiveStream.streamKey} status updated to ${isLive ? 'live' : 'ended'} successfully (case-insensitive match)`);
            return;
          }
        }
      } catch (fallbackError) {
        console.error(`Error in case-insensitive fallback search: ${fallbackError.message}`);
      }
      
      return;
    }
    
    // Update the stream status with increased timeout
    const updateData = {
      streamStatus: isLive ? 'live' : 'ended',
      lastStreamTime: isLive ? new Date() : undefined,
      endTime: isLive ? undefined : new Date()
    };

    // Add soft delete fields if stream is ending
    if (!isLive) {
      updateData.isDeleted = true;
      updateData.deletedAt = new Date();
    }

    const result = await Stream.findOneAndUpdate(
      { _id: stream._id }, // Use _id for more reliable updates
      updateData,
      { 
        new: true,       // Return the updated document
        maxTimeMS: 30000 // Increase timeout to 30 seconds
      }
    );
    
    if (result) {
      console.log(`Stream ${streamKey} status updated to ${isLive ? 'live' : 'ended'} successfully`);
    } else {
      console.warn(`Stream with key ${streamKey} not found in database during update`);
    }
  } catch (error) {
    console.error(`Failed to update stream status: ${error.message}`);
    
    // If it's a timeout error, try one more time with even higher timeout
    if (error.message && error.message.includes('timed out')) {
      try {
        console.log(`Retrying update for stream ${streamKey} with higher timeout...`);
        
        // Try to find the stream first
        const stream = await Stream.findOne({ streamKey }).maxTimeMS(60000);
        
        if (!stream) {
          console.warn(`Stream with key ${streamKey} not found during retry`);
          return;
        }
        
        const result = await Stream.findOneAndUpdate(
          { _id: stream._id }, // Use _id for more reliable updates
          { 
            streamStatus: isLive ? 'live' : 'ended',
            lastStreamTime: isLive ? new Date() : undefined,
            endTime: isLive ? undefined : new Date()
          },
          { 
            new: true,
            maxTimeMS: 60000 // Increase timeout to 60 seconds for retry
          }
        );
        
        if (result) {
          console.log(`Stream ${streamKey} status updated successfully on retry`);
        } else {
          console.warn(`Stream with key ${streamKey} not found during retry update`);
        }
      } catch (retryError) {
        console.error(`Retry failed for stream status update: ${retryError.message}`);
      }
    }
    
    // Don't throw the error to prevent crashing the media server
  }
};

module.exports = {
  verifyPublishToken,
  extractTokenFromRtmpArgs,
  logAuthFailure,
  updateStreamStatus
}; 
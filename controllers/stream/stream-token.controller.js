/**
 * Stream Token Controller
 * Handles generation of tokens for secure RTMP publishing
 */

const jwt = require('jsonwebtoken');
const User = require('../../Models/auth/user/user.model');
const Stream = require('../../Models/stream/stream.model');
const config = require('../../config');
const crypto = require('crypto');
const {
  ensureStreamKey,
  generatePlaybackUrls,
  generateAuthenticatedRtmpUrl,
  generateBuiltInAuthParams
} = require('../../utils/stream-utils');

/**
 * Generate a stream token for RTMP authentication
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const generateStreamTokenController = async (req, res) => {
  try {
    const userId = req.user._id;
    const { streamId } = req.body;
    
    if (!streamId) {
      return res.status(400).json({
        status: 400,
        message: 'Stream ID is required'
      });
    }
    
    // Verify user is authorized to stream
    const user = await User.findById(userId);
    if (!user) {
      return res.status(401).json({
        status: 401,
        message: 'User not found'
      });
    }
    
    if (!user.isStreamCreator) {
      return res.status(403).json({
        status: 403,
        message: 'You are not authorized to create streams'
      });
    }
    
    // Verify stream belongs to this user
    const stream = await Stream.findOne({
      _id: streamId,
      user: userId
    });
    
    if (!stream) {
      return res.status(404).json({
        status: 404,
        message: 'Stream not found or does not belong to you'
      });
    }
    
    // Ensure stream has a streamKey using shared utility
    const streamKey = await ensureStreamKey(stream, userId);

    // Generate NodeMediaServer built-in auth parameters
    const expiresInSeconds = req.body.expiresIn || 4 * 60 * 60; // 4 hours default
    const authParams = generateBuiltInAuthParams(streamKey, expiresInSeconds);

    // Generate authenticated RTMP URL with built-in auth
    const rtmpUrl = generateAuthenticatedRtmpUrl(streamKey, expiresInSeconds);

    // Generate playback URLs using shared utility
    const playbackUrls = generatePlaybackUrls(streamKey);

    // Store auth parameters in stream for consistency
    stream.currentAuthSign = authParams.sign;
    stream.currentAuthExpire = new Date(authParams.expire * 1000);
    stream.playbackUrls = playbackUrls;
    await stream.save();

    // Return the auth parameters and RTMP URL
    return res.status(200).json({
      status: 200,
      success: true,
      message: 'Stream authentication parameters generated successfully',
      data: {
        sign: authParams.sign,
        expire: authParams.expire,
        expiresIn: expiresInSeconds,
        streamKey: streamKey,
        rtmpUrl: rtmpUrl,
        playbackUrls,
        authType: 'built-in'
      }
    });
  } catch (error) {
    console.error('Error generating stream token:', error);
    return res.status(500).json({
      status: 500,
      message: 'Failed to generate stream token',
      error: error.message
    });
  }
};

/**
 * Validate a stream token
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const validateToken = async (req, res) => {
  try {
    const { token, streamKey } = req.body;
    
    if (!token || !streamKey) {
      return res.status(400).json({
        status: 400,
        message: 'Token and stream key are required'
      });
    }
    
    try {
      // Verify the token
      const decoded = jwt.verify(token, config.jwt.secret);
      
      // Check if token is for the specified stream
      if (decoded.streamKey !== streamKey) {
        return res.status(403).json({
          status: 403,
          message: 'Token is not valid for this stream',
          isValid: false
        });
      }
      
      // Token is valid
      return res.status(200).json({
        status: 200,
        success: true,
        message: 'Token is valid',
        isValid: true,
        data: {
          userId: decoded.userId,
          streamId: decoded.streamId,
          streamKey: decoded.streamKey,
          expiresAt: new Date(decoded.exp * 1000).toISOString()
        }
      });
    } catch (error) {
      // Token verification failed
      return res.status(401).json({
        status: 401,
        message: `Invalid token: ${error.message}`,
        isValid: false
      });
    }
  } catch (error) {
    console.error('Error validating stream token:', error);
    return res.status(500).json({
      status: 500,
      message: 'Failed to validate stream token',
      error: error.message
    });
  }
};

module.exports = {
  generateStreamToken: generateStreamTokenController,
  validateToken
};
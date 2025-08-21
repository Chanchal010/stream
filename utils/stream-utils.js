/**
 * Stream utilities for consistent stream key and token generation
 */

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');

/**
 * Generate a unique stream key for a user
 * This function ensures consistent stream key generation across all endpoints
 * @param {String} userId - User ID
 * @returns {String} - Stream key
 */
function generateStreamKey(userId) {
  const timestamp = Date.now().toString();
  const uniqueData = userId + timestamp;
  const hash = crypto.createHash('md5').update(uniqueData).digest('hex');
  return hash.substring(0, 16); // Take first 16 chars for a shorter key
}

/**
 * Generate a consistent JWT token for stream authentication
 * @param {String} userId - User ID
 * @param {String} streamId - Stream ID
 * @param {String} streamKey - Stream key
 * @param {Number} expiresInSeconds - Token expiration time in seconds (default: 4 hours)
 * @returns {Object} - Token data with token, payload, and expiration info
 */
function generateStreamToken(userId, streamId, streamKey, expiresInSeconds = 4 * 60 * 60) {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + expiresInSeconds;
  
  const tokenPayload = {
    userId: userId.toString(),
    streamId: streamId.toString(),
    streamKey: streamKey,
    type: 'stream',
    iat: iat,
    exp: exp
  };

  const token = jwt.sign(tokenPayload, config.jwt.secret);

  return {
    token,
    payload: tokenPayload,
    expiresIn: expiresInSeconds,
    expiresAt: new Date(exp * 1000)
  };
}

/**
 * Ensure a stream has a stream key, generating one if it doesn't exist
 * @param {Object} stream - Stream document
 * @param {String} userId - User ID
 * @returns {Promise<String>} - The stream key (existing or newly generated)
 */
async function ensureStreamKey(stream, userId) {
  if (!stream.streamKey) {
    stream.streamKey = generateStreamKey(userId.toString());
    await stream.save();
  }
  return stream.streamKey;
}

/**
 * Get or generate a stream token, reusing existing valid tokens when possible
 * @param {Object} stream - Stream document
 * @param {String} userId - User ID
 * @param {Number} expiresInSeconds - Token expiration time in seconds (default: 4 hours)
 * @returns {Promise<Object>} - Token data with token, payload, and expiration info
 */
async function getOrGenerateStreamToken(stream, userId, expiresInSeconds = 4 * 60 * 60) {
  const jwt = require('jsonwebtoken');
  const config = require('../config');

  // Check if stream has an existing valid token
  if (stream.currentToken && stream.tokenExpiresAt) {
    const now = new Date();
    const expirationTime = new Date(stream.tokenExpiresAt);

    // If token expires in more than 30 minutes, reuse it
    const timeUntilExpiry = expirationTime.getTime() - now.getTime();
    const thirtyMinutesInMs = 30 * 60 * 1000;

    if (timeUntilExpiry > thirtyMinutesInMs) {
      console.log(`Reusing existing token for stream ${stream._id} (expires in ${Math.round(timeUntilExpiry / 60000)} minutes)`);

      // Verify the token is still valid
      try {
        const decoded = jwt.verify(stream.currentToken, config.jwt.secret);
        return {
          token: stream.currentToken,
          payload: decoded,
          expiresIn: Math.floor(timeUntilExpiry / 1000),
          expiresAt: expirationTime,
          isReused: true
        };
      } catch (error) {
        console.log(`Existing token invalid, generating new one: ${error.message}`);
      }
    }
  }

  // Generate new token
  console.log(`Generating new token for stream ${stream._id}`);
  const tokenData = generateStreamToken(userId, stream._id, stream.streamKey, expiresInSeconds);

  // Store token in stream document for future reuse
  stream.currentToken = tokenData.token;
  stream.tokenExpiresAt = tokenData.expiresAt;
  await stream.save();

  return {
    ...tokenData,
    isReused: false
  };
}

/**
 * Generate consistent playback URLs for a stream
 * @param {String} streamKey - Stream key
 * @returns {Object} - Playback URLs object
 */
function generatePlaybackUrls(streamKey) {
  const rtmpPort = config.mediaServer.rtmp.port;
  const httpPort = config.mediaServer.http.port;
  const mediaServerHost = config.mediaServer.host;

  return {
    rtmp: `rtmp://${mediaServerHost}:${rtmpPort}/live/${streamKey}`,
    hls: `http://${mediaServerHost}:${httpPort}/live/${streamKey}/index.m3u8`,
    flv: `http://${mediaServerHost}:${httpPort}/live/${streamKey}.flv`,
    dash: `http://${mediaServerHost}:${httpPort}/live/${streamKey}/index.mpd`
  };
}

/**
 * Generate NodeMediaServer built-in authentication parameters
 * @param {String} streamKey - Stream key
 * @param {Number} expiresInSeconds - Expiration time in seconds (default: 4 hours)
 * @returns {Object} - Object with sign and expire parameters
 */
function generateBuiltInAuthParams(streamKey, expiresInSeconds = 4 * 60 * 60) {
  const crypto = require('crypto');
  const expire = Math.floor(Date.now() / 1000) + expiresInSeconds;

  // NodeMediaServer built-in auth format: /live/STREAM_NAME-EXPIRE-SECRET
  const hashValue = `/live/${streamKey}-${expire}-${config.mediaServer.auth.secret}`;
  const sign = crypto.createHash('md5').update(hashValue).digest('hex');

  return { sign, expire };
}

/**
 * Generate authenticated RTMP URL with NodeMediaServer built-in auth
 * @param {String} streamKey - Stream key
 * @param {Number} expiresInSeconds - Expiration time in seconds (default: 4 hours)
 * @returns {String} - Authenticated RTMP URL
 */
function generateAuthenticatedRtmpUrl(streamKey, expiresInSeconds = 4 * 60 * 60) {
  const rtmpPort = config.mediaServer.rtmp.port;
  const mediaServerHost = config.mediaServer.host;

  // Generate NodeMediaServer compatible sign and expire parameters
  const { sign, expire } = generateBuiltInAuthParams(streamKey, expiresInSeconds);

  return `rtmp://${mediaServerHost}:${rtmpPort}/live/${streamKey}?sign=${sign}&expire=${expire}`;
}

module.exports = {
  generateStreamKey,
  generateStreamToken,
  ensureStreamKey,
  getOrGenerateStreamToken,
  generatePlaybackUrls,
  generateAuthenticatedRtmpUrl,
  generateBuiltInAuthParams
};

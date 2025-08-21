/**
 * Playback URL Generator
 * Handles generation of playback URLs for different streaming formats
 */

const config = require("../config");

class PlaybackUrlGenerator {
    /**
     * Generate playback URLs for recorded videos (S3-based)
     * @param {String} streamKey - Stream key
     * @returns {Object} - Playback URLs object
     */
    static generateRecordedVideoPlaybackUrls(streamKey) {
        const s3Config = config.aws?.s3;
        
        if (!s3Config || !s3Config.bucketName) {
            console.warn('S3 configuration not found, falling back to local URLs');
            return this.generateLocalPlaybackUrls(streamKey);
        }

        const baseUrl = s3Config.cloudFrontUrl || `https://${s3Config.bucketName}.s3.${s3Config.region}.amazonaws.com`;
        
        return {
            hls: `${baseUrl}/recorded/${streamKey}/master.m3u8`,
            dash: `${baseUrl}/recorded/${streamKey}/index.mpd`,
            mp4: `${baseUrl}/recorded/${streamKey}/video.mp4`,
            thumbnail: `${baseUrl}/recorded/${streamKey}/thumbnail.jpg`,
            // Quality variants
            variants: {
                '720p': `${baseUrl}/recorded/${streamKey}/720p/index.m3u8`,
                '480p': `${baseUrl}/recorded/${streamKey}/480p/index.m3u8`,
                '360p': `${baseUrl}/recorded/${streamKey}/360p/index.m3u8`
            }
        };
    }

    /**
     * Generate local playback URLs for recorded videos
     * @param {String} streamKey - Stream key
     * @returns {Object} - Local playback URLs object
     */
    static generateLocalPlaybackUrls(streamKey) {
        const mediaServerHost = config.mediaServer.host;
        const staticFilePort = config.mediaServer.http.port || 8589;

        return {
            hls: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/master.m3u8`,
            dash: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/index.mpd`,
            mp4: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/video.mp4`,
            thumbnail: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/thumbnail.jpg`,
            // Quality variants
            variants: {
                '720p': `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/720p/index.m3u8`,
                '480p': `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/480p/index.m3u8`,
                '360p': `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/360p/index.m3u8`
            }
        };
    }

    /**
     * Generate live stream playback URLs
     * @param {String} streamKey - Stream key
     * @returns {Object} - Live playback URLs object
     */
    static generateLivePlaybackUrls(streamKey) {
        const rtmpPort = config.mediaServer.rtmp.port;
        const httpPort = config.mediaServer.http.port;
        const mediaServerHost = config.mediaServer.host;

        return {
            rtmp: `rtmp://${mediaServerHost}:${rtmpPort}/live/${streamKey}`,
            hls: `http://${mediaServerHost}:${httpPort}/live/${streamKey}/index.m3u8`,
            flv: `http://${mediaServerHost}:${httpPort}/live/${streamKey}.flv`,
            dash: `http://${mediaServerHost}:${httpPort}/live/${streamKey}/index.mpd`,
            // WebRTC (if supported)
            webrtc: `ws://${mediaServerHost}:${httpPort}/live/${streamKey}.webrtc`
        };
    }

    /**
     * Generate authenticated RTMP URL for publishing
     * @param {String} streamKey - Stream key
     * @param {Number} expiresInSeconds - Expiration time in seconds
     * @returns {String} - Authenticated RTMP URL
     */
    static generateAuthenticatedRtmpUrl(streamKey, expiresInSeconds = 4 * 60 * 60) {
        const crypto = require('crypto');
        const rtmpPort = config.mediaServer.rtmp.port;
        const mediaServerHost = config.mediaServer.host;
        const authSecret = config.mediaServer.auth?.secret || 'default-secret';

        const expire = Math.floor(Date.now() / 1000) + expiresInSeconds;
        const hashValue = `/live/${streamKey}-${expire}-${authSecret}`;
        const sign = crypto.createHash('md5').update(hashValue).digest('hex');

        return `rtmp://${mediaServerHost}:${rtmpPort}/live/${streamKey}?sign=${sign}&expire=${expire}`;
    }

    /**
     * Generate variant URLs for recorded streams
     * @param {String} streamKey - Stream key
     * @param {String} processingStatus - Processing status of the stream
     * @returns {Object} - Variant URLs object
     */
    static generateVariantUrls(streamKey, processingStatus = 'ready') {
        if (processingStatus !== 'ready') {
            return null;
        }

        const config = require('../config');
        const s3Config = config.aws?.s3;

        // Check if using S3 or local storage
        if (s3Config && s3Config.uploadEnabled && s3Config.bucketName) {
            // S3-based variant URLs
            const baseUrl = s3Config.cloudFrontUrl || `https://${s3Config.bucketName}.s3.${s3Config.region}.amazonaws.com`;

            return {
                enabled: config.mediaServer.trans.adaptiveBitrate.enabled,
                masterPlaylist: `${baseUrl}/recorded/${streamKey}/master.m3u8`,
                variants: config.mediaServer.trans.adaptiveBitrate.variantsConfig.map((variant) => ({
                    name: variant.name,
                    resolution: `${variant.width}x${variant.height}`,
                    bitrate: variant.bitrate,
                    url: `${baseUrl}/recorded/${streamKey}/${variant.name}/index.m3u8`
                }))
            };
        } else {
            // Local storage variant URLs
            const mediaServerHost = config.mediaServer.host;
            const staticFilePort = config.mediaServer.http.port;

            return {
                enabled: config.mediaServer.trans.adaptiveBitrate.enabled,
                masterPlaylist: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/master.m3u8`,
                variants: config.mediaServer.trans.adaptiveBitrate.variantsConfig.map((variant) => ({
                    name: variant.name,
                    resolution: `${variant.width}x${variant.height}`,
                    bitrate: variant.bitrate,
                    url: `http://${mediaServerHost}:${staticFilePort}/recorded/${streamKey}/${variant.name}/index.m3u8`
                }))
            };
        }
    }

    /**
     * Get appropriate playback URLs based on stream type
     * @param {String} streamKey - Stream key
     * @param {String} streamType - 'live' or 'recorded'
     * @param {Object} options - Additional options
     * @returns {Object} - Playback URLs object
     */
    static getPlaybackUrls(streamKey, streamType = 'live', options = {}) {
        switch (streamType) {
            case 'recorded':
                return options.useLocal
                    ? this.generateLocalPlaybackUrls(streamKey)
                    : this.generateRecordedVideoPlaybackUrls(streamKey);
            case 'live':
                return this.generateLivePlaybackUrls(streamKey);
            default:
                throw new Error(`Unknown stream type: ${streamType}`);
        }
    }

    /**
     * Validate playback URL accessibility
     * @param {String} url - URL to validate
     * @returns {Promise<Boolean>} - Whether URL is accessible
     */
    static async validatePlaybackUrl(url) {
        try {
            const fetch = require('node-fetch');
            const response = await fetch(url, { method: 'HEAD', timeout: 5000 });
            return response.ok;
        } catch (error) {
            console.warn(`Playback URL validation failed for ${url}:`, error.message);
            return false;
        }
    }
}

// Export the class and make static methods available directly
module.exports = PlaybackUrlGenerator;
module.exports.generateRecordedVideoPlaybackUrls = PlaybackUrlGenerator.generateRecordedVideoPlaybackUrls;
module.exports.generateLocalPlaybackUrls = PlaybackUrlGenerator.generateLocalPlaybackUrls;
module.exports.generateLivePlaybackUrls = PlaybackUrlGenerator.generateLivePlaybackUrls;
module.exports.generateAuthenticatedRtmpUrl = PlaybackUrlGenerator.generateAuthenticatedRtmpUrl;
module.exports.getPlaybackUrls = PlaybackUrlGenerator.getPlaybackUrls;
module.exports.validatePlaybackUrl = PlaybackUrlGenerator.validatePlaybackUrl;

/**
 * Live HLS Packager
 * Handles HLS packaging for live streams with sliding window and live edge behavior
 */

const fs = require('fs');
const path = require('path');
const config = require('../config');

class LiveHLSPackager {
    constructor() {
        this.activePackagers = new Map(); // Track active HLS packagers
    }

    /**
     * Start HLS packaging for a live stream
     * @param {String} streamKey - Stream key
     * @param {String} streamId - Stream ID
     * @returns {Object} - Packager result
     */
    async startHLSPackaging(streamKey, streamId) {
        try {
            console.log(`📦 Starting HLS packaging for stream: ${streamKey}`);

            const hlsDir = path.join(config.mediaServer.http.mediaroot, 'live', streamKey);
            
            // Create HLS directory if it doesn't exist
            if (!fs.existsSync(hlsDir)) {
                fs.mkdirSync(hlsDir, { recursive: true });
                console.log(`📁 Created HLS directory: ${hlsDir}`);
            }

            // HLS packaging configuration for live streaming
            const hlsConfig = {
                segmentDuration: 4,        // 4-second segments
                playlistSize: 6,           // Keep only 6 segments (24 seconds of content)
                deleteOldSegments: true,   // Delete old segments to maintain live edge
                liveEdgeSegments: 3        // Start playback 3 segments from live edge
            };

            // Store packager configuration
            this.activePackagers.set(streamKey, {
                streamId,
                streamKey,
                hlsDir,
                config: hlsConfig,
                startTime: new Date(),
                segmentCount: 0
            });

            // Generate initial live playlist
            await this.generateLivePlaylist(streamKey, hlsConfig);

            console.log(`✅ HLS packaging started for stream: ${streamKey}`);
            return {
                success: true,
                hlsDir,
                playlistUrl: `http://${config.mediaServer.host}:${config.mediaServer.http.port}/live/${streamKey}/index.m3u8`
            };

        } catch (error) {
            console.error(`❌ Error starting HLS packaging for ${streamKey}:`, error);
            return {
                success: false,
                error: error.message
            };
        }
    }

    /**
     * Generate live HLS playlist with sliding window
     * @param {String} streamKey - Stream key
     * @param {Object} hlsConfig - HLS configuration
     */
    async generateLivePlaylist(streamKey, hlsConfig) {
        try {
            const packager = this.activePackagers.get(streamKey);
            if (!packager) {
                throw new Error(`No active packager found for stream: ${streamKey}`);
            }

            const playlistPath = path.join(packager.hlsDir, 'index.m3u8');
            
            // Generate live playlist content
            const playlistContent = this.generateLivePlaylistContent(streamKey, hlsConfig);
            
            // Write playlist file
            fs.writeFileSync(playlistPath, playlistContent);
            
            console.log(`📝 Generated live playlist for ${streamKey}`);

        } catch (error) {
            console.error(`❌ Error generating live playlist for ${streamKey}:`, error);
        }
    }

    /**
     * Generate live HLS playlist content with proper live edge behavior
     * @param {String} streamKey - Stream key
     * @param {Object} hlsConfig - HLS configuration
     * @returns {String} - Playlist content
     */
    generateLivePlaylistContent(streamKey, hlsConfig) {
        const packager = this.activePackagers.get(streamKey);
        const currentTime = Date.now();
        const elapsedSeconds = Math.floor((currentTime - packager.startTime.getTime()) / 1000);
        
        // Calculate current segment number
        const currentSegment = Math.floor(elapsedSeconds / hlsConfig.segmentDuration);
        
        // Calculate which segments to include (sliding window)
        const startSegment = Math.max(0, currentSegment - hlsConfig.playlistSize + 1);
        const endSegment = currentSegment;
        
        // Generate playlist header
        let playlist = '#EXTM3U\n';
        playlist += '#EXT-X-VERSION:3\n';
        playlist += `#EXT-X-TARGETDURATION:${hlsConfig.segmentDuration}\n`;
        playlist += `#EXT-X-MEDIA-SEQUENCE:${startSegment}\n`;
        
        // Add segments to playlist (sliding window)
        for (let i = startSegment; i <= endSegment; i++) {
            playlist += `#EXTINF:${hlsConfig.segmentDuration}.0,\n`;
            playlist += `segment_${i.toString().padStart(6, '0')}.ts\n`;
        }
        
        // Note: Do NOT add #EXT-X-ENDLIST for live streams
        // This keeps the playlist "live" and players will continue polling for updates
        
        return playlist;
    }

    /**
     * Update HLS playlist (called periodically during live streaming)
     * @param {String} streamKey - Stream key
     */
    async updateLivePlaylist(streamKey) {
        try {
            const packager = this.activePackagers.get(streamKey);
            if (!packager) {
                return;
            }

            await this.generateLivePlaylist(streamKey, packager.config);
            
            // Clean up old segments to maintain live edge
            await this.cleanupOldSegments(streamKey, packager.config);

        } catch (error) {
            console.error(`❌ Error updating live playlist for ${streamKey}:`, error);
        }
    }

    /**
     * Clean up old segments to maintain live edge behavior
     * @param {String} streamKey - Stream key
     * @param {Object} hlsConfig - HLS configuration
     */
    async cleanupOldSegments(streamKey, hlsConfig) {
        try {
            if (!hlsConfig.deleteOldSegments) {
                return;
            }

            const packager = this.activePackagers.get(streamKey);
            const currentTime = Date.now();
            const elapsedSeconds = Math.floor((currentTime - packager.startTime.getTime()) / 1000);
            const currentSegment = Math.floor(elapsedSeconds / hlsConfig.segmentDuration);
            
            // Calculate segments to keep
            const keepFromSegment = Math.max(0, currentSegment - hlsConfig.playlistSize);
            
            // Delete old segment files
            const hlsDir = packager.hlsDir;
            const files = fs.readdirSync(hlsDir);
            
            for (const file of files) {
                if (file.startsWith('segment_') && file.endsWith('.ts')) {
                    const segmentNumber = parseInt(file.match(/segment_(\d+)\.ts/)[1]);
                    
                    if (segmentNumber < keepFromSegment) {
                        const filePath = path.join(hlsDir, file);
                        fs.unlinkSync(filePath);
                        console.log(`🗑️ Deleted old segment: ${file}`);
                    }
                }
            }

        } catch (error) {
            console.error(`❌ Error cleaning up old segments for ${streamKey}:`, error);
        }
    }

    /**
     * Stop HLS packaging for a stream
     * @param {String} streamKey - Stream key
     */
    async stopHLSPackaging(streamKey) {
        try {
            console.log(`🛑 Stopping HLS packaging for stream: ${streamKey}`);

            const packager = this.activePackagers.get(streamKey);
            if (!packager) {
                console.log(`⚠️ No active packager found for stream: ${streamKey}`);
                return;
            }

            // Generate final playlist with EXT-X-ENDLIST
            const playlistPath = path.join(packager.hlsDir, 'index.m3u8');
            const finalPlaylist = this.generateFinalPlaylist(streamKey, packager.config);
            fs.writeFileSync(playlistPath, finalPlaylist);

            // Remove from active packagers
            this.activePackagers.delete(streamKey);

            console.log(`✅ HLS packaging stopped for stream: ${streamKey}`);

        } catch (error) {
            console.error(`❌ Error stopping HLS packaging for ${streamKey}:`, error);
        }
    }

    /**
     * Generate final HLS playlist with EXT-X-ENDLIST
     * @param {String} streamKey - Stream key
     * @param {Object} hlsConfig - HLS configuration
     * @returns {String} - Final playlist content
     */
    generateFinalPlaylist(streamKey, hlsConfig) {
        const livePlaylist = this.generateLivePlaylistContent(streamKey, hlsConfig);
        return livePlaylist + '#EXT-X-ENDLIST\n';
    }

    /**
     * Get live edge position for late joiners
     * @param {String} streamKey - Stream key
     * @returns {Object} - Live edge information
     */
    getLiveEdgePosition(streamKey) {
        try {
            const packager = this.activePackagers.get(streamKey);
            if (!packager) {
                return {
                    isLive: false,
                    error: 'Stream not found or not live'
                };
            }

            const currentTime = Date.now();
            const elapsedSeconds = Math.floor((currentTime - packager.startTime.getTime()) / 1000);
            const currentSegment = Math.floor(elapsedSeconds / packager.config.segmentDuration);
            
            // Calculate live edge position (a few segments behind current)
            const liveEdgeSegment = Math.max(0, currentSegment - packager.config.liveEdgeSegments);
            const liveEdgePosition = liveEdgeSegment * packager.config.segmentDuration;

            return {
                isLive: true,
                currentPosition: liveEdgePosition,
                elapsedSeconds: elapsedSeconds,
                currentSegment: currentSegment,
                liveEdgeSegment: liveEdgeSegment,
                segmentDuration: packager.config.segmentDuration
            };

        } catch (error) {
            console.error(`❌ Error getting live edge position for ${streamKey}:`, error);
            return {
                isLive: false,
                error: error.message
            };
        }
    }

    /**
     * Start playlist update interval for a stream
     * @param {String} streamKey - Stream key
     * @param {Number} updateInterval - Update interval in milliseconds (default: 2000ms)
     */
    startPlaylistUpdates(streamKey, updateInterval = 2000) {
        const packager = this.activePackagers.get(streamKey);
        if (!packager) {
            return;
        }

        // Update playlist every 2 seconds
        packager.updateInterval = setInterval(() => {
            this.updateLivePlaylist(streamKey);
        }, updateInterval);

        console.log(`⏰ Started playlist updates for ${streamKey} (every ${updateInterval}ms)`);
    }

    /**
     * Stop playlist updates for a stream
     * @param {String} streamKey - Stream key
     */
    stopPlaylistUpdates(streamKey) {
        const packager = this.activePackagers.get(streamKey);
        if (packager && packager.updateInterval) {
            clearInterval(packager.updateInterval);
            delete packager.updateInterval;
            console.log(`⏰ Stopped playlist updates for ${streamKey}`);
        }
    }

    /**
     * Get active packagers count
     * @returns {Number} - Number of active packagers
     */
    getActivePackagersCount() {
        return this.activePackagers.size;
    }

    /**
     * Check if a stream is being packaged
     * @param {String} streamKey - Stream key
     * @returns {Boolean} - Whether the stream is being packaged
     */
    isStreamActive(streamKey) {
        return this.activePackagers.has(streamKey);
    }
}

// Create singleton instance
const liveHLSPackager = new LiveHLSPackager();

module.exports = liveHLSPackager;
module.exports.LiveHLSPackager = LiveHLSPackager;

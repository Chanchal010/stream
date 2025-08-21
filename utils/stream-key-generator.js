/**
 * Stream Key Generator
 * Handles generation of unique stream keys for recorded videos
 */

const crypto = require("crypto");

class StreamKeyGenerator {
    /**
     * Generate a unique stream key for recorded videos
     * @param {String} userId - User ID
     * @returns {String} - Unique stream key
     */
    static generateRecordedStreamKey(userId) {
        const timestamp = Date.now().toString();
        const randomString = crypto.randomBytes(8).toString("hex");
        return `rec_${userId.substring(0, 8)}_${timestamp.substring(timestamp.length - 6)}_${randomString}`;
    }

    /**
     * Generate a unique stream key for live streams
     * @param {String} userId - User ID
     * @returns {String} - Unique stream key
     */
    static generateLiveStreamKey(userId) {
        const timestamp = Date.now().toString();
        const uniqueData = userId + timestamp;
        const hash = crypto.createHash('md5').update(uniqueData).digest('hex');
        return hash.substring(0, 16); // Take first 16 chars for a shorter key
    }

    /**
     * Validate stream key format
     * @param {String} streamKey - Stream key to validate
     * @returns {Object} - Validation result with isValid and type
     */
    static validateStreamKey(streamKey) {
        if (!streamKey || typeof streamKey !== 'string') {
            return { isValid: false, type: null, error: 'Invalid stream key format' };
        }

        // Check if it's a recorded stream key
        if (streamKey.startsWith('rec_')) {
            const parts = streamKey.split('_');
            if (parts.length === 4 && parts[1].length >= 6 && parts[2].length === 6 && parts[3].length === 16) {
                return { isValid: true, type: 'recorded' };
            }
        }

        // Check if it's a live stream key (16 character hex)
        if (/^[a-f0-9]{16}$/i.test(streamKey)) {
            return { isValid: true, type: 'live' };
        }

        return { isValid: false, type: null, error: 'Unknown stream key format' };
    }

    /**
     * Extract user ID from recorded stream key
     * @param {String} streamKey - Recorded stream key
     * @returns {String|null} - User ID prefix or null if invalid
     */
    static extractUserIdFromRecordedKey(streamKey) {
        const validation = this.validateStreamKey(streamKey);
        if (validation.isValid && validation.type === 'recorded') {
            const parts = streamKey.split('_');
            return parts[1]; // Return the 8-character user ID prefix
        }
        return null;
    }
}

// Export the class and make static methods available directly
module.exports = StreamKeyGenerator;
module.exports.generateRecordedStreamKey = StreamKeyGenerator.generateRecordedStreamKey;
module.exports.generateLiveStreamKey = StreamKeyGenerator.generateLiveStreamKey;
module.exports.validateStreamKey = StreamKeyGenerator.validateStreamKey;
module.exports.extractUserIdFromRecordedKey = StreamKeyGenerator.extractUserIdFromRecordedKey;

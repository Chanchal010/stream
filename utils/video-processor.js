/**
 * Video Processor
 * Handles video processing, transcoding, and duration detection
 */

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const config = require("../config");
const { uploadToS3 } = require("./s3-uploader");

class VideoProcessor {
    constructor() {
        this.activeProcesses = new Map(); // Track active processing jobs
        this.maxConcurrentJobs = config.processing?.maxConcurrentJobs || 3;
        this.processingQueue = [];
    }

    /**
     * Get video duration using FFprobe
     * @param {String} videoPath - Path to video file
     * @returns {Promise<Number>} - Duration in seconds
     */
    async getVideoDurationFFprobe(videoPath) {
        return new Promise((resolve, reject) => {
            let ffprobePath;
            if (config.mediaServer && config.mediaServer.trans && config.mediaServer.trans.ffmpeg) {
                // Get the directory and replace the executable name
                const path = require('path');
                const ffmpegPath = config.mediaServer.trans.ffmpeg;
                const dir = path.dirname(ffmpegPath);
                const ext = path.extname(ffmpegPath);
                ffprobePath = path.join(dir, `ffprobe${ext}`);
            } else {
                ffprobePath = 'ffprobe';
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
     * Process video with FFmpeg for multiple quality variants
     * @param {String} inputPath - Input video path
     * @param {String} outputDir - Output directory
     * @param {String} streamKey - Stream key
     * @returns {Promise<void>}
     */
    async processVideoWithFFmpeg(inputPath, outputDir, streamKey) {
        return new Promise((resolve, reject) => {
            const ffmpegPath = config.mediaServer.trans.ffmpeg;
            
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
                    this.createMasterPlaylist(outputDir, qualities);
                    // Create main index playlist (highest quality)
                    fs.copyFileSync(path.join(outputDir, '720p', 'index.m3u8'), path.join(outputDir, 'index.m3u8'));
                    console.log(`✅ All transcoding completed for ${streamKey}`);
                    resolve();
                })
                .catch(reject);
        });
    }

    /**
     * Create master playlist for adaptive streaming
     * @param {String} outputDir - Output directory
     * @param {Array} qualities - Quality configurations
     */
    createMasterPlaylist(outputDir, qualities) {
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
     * @param {String} streamKey - Stream key
     * @param {String} outputDir - Output directory
     * @returns {Promise<void>}
     */
    async uploadToS3AfterTranscoding(streamKey, outputDir) {
        return new Promise(async (resolve, reject) => {
            try {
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
     * Check if processing queue has capacity
     * @returns {Boolean} - Whether new jobs can be accepted
     */
    hasCapacity() {
        return this.activeProcesses.size < this.maxConcurrentJobs;
    }

    /**
     * Add job to processing queue
     * @param {Object} job - Processing job details
     */
    addToQueue(job) {
        this.processingQueue.push(job);
        this.processQueue();
    }

    /**
     * Process queued jobs
     */
    async processQueue() {
        if (!this.hasCapacity() || this.processingQueue.length === 0) {
            return;
        }

        const job = this.processingQueue.shift();
        this.activeProcesses.set(job.streamId, job);

        try {
            await this.executeJob(job);
        } catch (error) {
            console.error(`Job execution failed for stream ${job.streamId}:`, error);
        } finally {
            this.activeProcesses.delete(job.streamId);
            // Process next job in queue
            this.processQueue();
        }
    }

    /**
     * Execute a processing job
     * @param {Object} job - Job to execute
     */
    async executeJob(job) {
        // Implementation depends on job type
        console.log(`Executing job for stream: ${job.streamId}`);
        // This would call the appropriate processing method
    }
}

// Create singleton instance
const videoProcessor = new VideoProcessor();

module.exports = videoProcessor;

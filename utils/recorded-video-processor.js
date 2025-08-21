/**
 * Dedicated processor for recorded videos (separate from live streaming)
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('../config');

class RecordedVideoProcessor {

    /**
     * Process complete video file for recorded streaming
     */
    static async processRecordedVideo(options) {
        const { inputPath, outputDir, streamKey, deleteOnComplete = true } = options;

        return new Promise((resolve, reject) => {
            try {
                console.log(`Starting recorded video processing for: ${streamKey}`);

                // Ensure output directory exists
                if (!fs.existsSync(outputDir)) {
                    fs.mkdirSync(outputDir, { recursive: true });
                }

                // Get video info first
                this.getVideoInfo(inputPath)
                    .then(videoInfo => {
                        console.log(`Video info for ${streamKey}:`, videoInfo);

                        // Process with adaptive bitrate if enabled
                        if (config.mediaServer.trans.adaptiveBitrate.enabled) {
                            return this.processWithAdaptiveBitrate(inputPath, outputDir, streamKey, videoInfo);
                        } else {
                            return this.processStandardVideo(inputPath, outputDir, streamKey, videoInfo);
                        }
                    })
                    .then(result => {
                        console.log(`Video processing completed for ${streamKey}`);

                        // Clean up original file if requested
                        if (deleteOnComplete && fs.existsSync(inputPath)) {
                            fs.unlinkSync(inputPath);
                            console.log(`Original file deleted: ${inputPath}`);
                        }

                        resolve(result);
                    })
                    .catch(reject);

            } catch (error) {
                console.error(`Error in recorded video processing: ${error.message}`);
                reject(error);
            }
        });
    }

    /**
     * Get comprehensive video information
     */
    static getVideoInfo(videoPath) {
        return new Promise((resolve, reject) => {
            const ffmpegPath = config.mediaServer.trans.ffmpeg;

            // Use ffprobe to get detailed video information
            let ffprobePath = ffmpegPath.replace('ffmpeg', 'ffprobe');
            if (ffmpegPath.includes('ffmpeg.exe')) {
                ffprobePath = ffmpegPath.replace('ffmpeg.exe', 'ffprobe.exe');
            }

            const args = [
                '-v', 'quiet',
                '-print_format', 'json',
                '-show_format',
                '-show_streams',
                videoPath
            ];

            const ffprobeProcess = spawn(ffprobePath, args);
            let output = '';

            ffprobeProcess.stdout.on('data', (data) => {
                output += data.toString();
            });

            ffprobeProcess.on('close', (code) => {
                if (code === 0) {
                    try {
                        const videoInfo = JSON.parse(output);
                        const videoStream = videoInfo.streams.find(s => s.codec_type === 'video');
                        const audioStream = videoInfo.streams.find(s => s.codec_type === 'audio');

                        resolve({
                            duration: parseFloat(videoInfo.format.duration),
                            bitrate: parseInt(videoInfo.format.bit_rate) || 0,
                            size: parseInt(videoInfo.format.size) || 0,
                            video: videoStream ? {
                                codec: videoStream.codec_name,
                                width: videoStream.width,
                                height: videoStream.height,
                                fps: eval(videoStream.r_frame_rate) || 30,
                                bitrate: parseInt(videoStream.bit_rate) || 0
                            } : null,
                            audio: audioStream ? {
                                codec: audioStream.codec_name,
                                sampleRate: parseInt(audioStream.sample_rate) || 48000,
                                channels: audioStream.channels || 2,
                                bitrate: parseInt(audioStream.bit_rate) || 0
                            } : null
                        });
                    } catch (parseError) {
                        reject(new Error(`Failed to parse video info: ${parseError.message}`));
                    }
                } else {
                    reject(new Error(`FFprobe failed with code ${code}`));
                }
            });

            ffprobeProcess.on('error', (err) => {
                reject(new Error(`FFprobe error: ${err.message}`));
            });
        });
    }

    /**
     * Process video with adaptive bitrate (multiple qualities)
     */
    static processWithAdaptiveBitrate(inputPath, outputDir, streamKey, videoInfo) {
        return new Promise((resolve, reject) => {
            const ffmpegPath = config.mediaServer.trans.ffmpeg;
            const variants = config.mediaServer.trans.adaptiveBitrate.variantsConfig;

            // Create variant directories
            variants.forEach((variant, index) => {
                const variantDir = path.join(outputDir, index.toString());
                if (!fs.existsSync(variantDir)) {
                    fs.mkdirSync(variantDir, { recursive: true });
                }
            });

            // Build FFmpeg command for complete video processing (not segmented)
            const args = [
                '-i', inputPath,
                '-c:a', 'aac',
                '-ar', '48000',
                '-c:v', 'libx264',
                '-preset', 'medium', // Better quality for recorded content
                '-crf', '23', // Good quality setting
                '-g', '60', // GOP size suitable for seeking
                '-keyint_min', '60',
                '-sc_threshold', '0',
                '-profile:v', 'main',
                '-level', '4.0',
                '-movflags', '+faststart', // Enable fast start for better streaming
                '-hls_time', '6', // Longer segments for recorded content
                '-hls_list_size', '0', // Keep all segments
                '-hls_flags', 'independent_segments',
                '-hls_segment_type', 'mpegts',
                '-start_number', '0',
                '-master_pl_name', 'master.m3u8'
            ];

            // Add variant-specific options
            let variantMaps = [];

            variants.forEach((variant, index) => {
                // Video stream
                args.push('-map', '0:v:0');
                args.push(`-s:v:${index}`, `${variant.width}x${variant.height}`);
                args.push(`-b:v:${index}`, variant.bitrate);
                args.push(`-maxrate:v:${index}`, variant.bitrate);
                args.push(`-bufsize:v:${index}`, `${parseInt(variant.bitrate.replace('k', '')) * 2}k`);

                // Audio stream
                args.push('-map', '0:a:0?');
                args.push(`-b:a:${index}`, variant.audio || '128k');

                variantMaps.push(`v:${index},a:${index}`);
            });

            // Add var_stream_map
            args.push('-var_stream_map', variantMaps.join(' '));

            // Output paths
            args.push('-hls_segment_filename', path.join(outputDir, '%v', 'segment_%d.ts'));
            args.push(path.join(outputDir, '%v', 'index.m3u8'));

            console.log(`Starting FFmpeg for recorded video: ${streamKey}`);
            console.log(`FFmpeg command: ${ffmpegPath} ${args.join(' ')}`);

            const ffmpegProcess = spawn(ffmpegPath, args);

            let stderr = '';

            ffmpegProcess.stdout.on('data', (data) => {
                console.log(`[FFmpeg stdout] ${data.toString().trim()}`);
            });

            ffmpegProcess.stderr.on('data', (data) => {
                stderr += data.toString();
                console.log(`[FFmpeg stderr] ${data.toString().trim()}`);
            });

            ffmpegProcess.on('close', (code) => {
                if (code === 0) {
                    console.log(`FFmpeg completed successfully for ${streamKey}`);

                    // Create master playlist
                    this.createMasterPlaylist(outputDir, variants)
                        .then(() => {
                            // Create redirect index.m3u8
                            const redirectPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:PROGRAM-ID=1\nmaster.m3u8\n';
                            fs.writeFileSync(path.join(outputDir, 'index.m3u8'), redirectPlaylist);

                            resolve({
                                success: true,
                                outputDir,
                                variants: variants.length,
                                duration: videoInfo.duration
                            });
                        })
                        .catch(reject);
                } else {
                    console.error(`FFmpeg failed with code ${code}`);
                    console.error('FFmpeg stderr:', stderr);
                    reject(new Error(`FFmpeg processing failed with code ${code}`));
                }
            });

            ffmpegProcess.on('error', (err) => {
                console.error(`FFmpeg process error: ${err.message}`);
                reject(err);
            });
        });
    }

    /**
     * Process video in standard quality
     */
    static processStandardVideo(inputPath, outputDir, streamKey, videoInfo) {
        return new Promise((resolve, reject) => {
            const ffmpegPath = config.mediaServer.trans.ffmpeg;

            const args = [
                '-i', inputPath,
                '-c:v', 'libx264',
                '-preset', 'medium',
                '-crf', '23',
                '-c:a', 'aac',
                '-ar', '48000',
                '-b:a', '128k',
                '-g', '60',
                '-keyint_min', '60',
                '-sc_threshold', '0',
                '-profile:v', 'main',
                '-level', '4.0',
                '-movflags', '+faststart',
                '-f', 'hls',
                '-hls_time', '6',
                '-hls_list_size', '0',
                '-hls_flags', 'independent_segments',
                '-hls_segment_type', 'mpegts',
                '-hls_segment_filename', path.join(outputDir, 'segment_%d.ts'),
                path.join(outputDir, 'index.m3u8')
            ];

            console.log(`Starting standard FFmpeg for: ${streamKey}`);

            const ffmpegProcess = spawn(ffmpegPath, args);

            ffmpegProcess.stdout.on('data', (data) => {
                console.log(`[FFmpeg stdout] ${data.toString().trim()}`);
            });

            ffmpegProcess.stderr.on('data', (data) => {
                console.log(`[FFmpeg stderr] ${data.toString().trim()}`);
            });

            ffmpegProcess.on('close', (code) => {
                if (code === 0) {
                    // Create master playlist for compatibility
                    const masterPlaylist = '#EXTM3U\n' +
                        '#EXT-X-VERSION:3\n' +
                        '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\n' +
                        'index.m3u8\n';
                    fs.writeFileSync(path.join(outputDir, 'master.m3u8'), masterPlaylist);

                    resolve({
                        success: true,
                        outputDir,
                        variants: 1,
                        duration: videoInfo.duration
                    });
                } else {
                    reject(new Error(`FFmpeg processing failed with code ${code}`));
                }
            });

            ffmpegProcess.on('error', (err) => {
                reject(err);
            });
        });
    }

    /**
     * Create master playlist for adaptive bitrate
     */
    static createMasterPlaylist(outputDir, variants) {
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
}

module.exports = RecordedVideoProcessor;

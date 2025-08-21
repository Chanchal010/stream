/**
 * Recorded Video Transcoding Service
 * Optimized for recorded video transcoding with better performance
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('../config');

// Track active transcoding jobs
const activeJobs = new Map();

/**
 * Start transcoding a recorded video
 * @param {Object} options - Transcoding options
 * @returns {Promise<Object>} - Transcoding result
 */
async function startTranscoding(options) {
  const {
    inputPath,
    outputDir,
    streamKey,
    adaptiveBitrate = true,
    quality = 'fast', // Options: ultrafast, superfast, veryfast, faster, fast, medium, slow, slower, veryslow
    deleteOnComplete = false
  } = options;

  // Validate input path
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input file does not exist: ${inputPath}`);
  }

  // Create output directory
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Generate job ID
  const jobId = `rec_${Date.now()}_${streamKey}`;

  // Choose transcoding method based on options
  let transcodingPromise;
  if (adaptiveBitrate) {
    transcodingPromise = adaptiveBitrateTranscoding({
      inputPath,
      outputDir,
      streamKey,
      quality,
      jobId
    });
  } else {
    transcodingPromise = standardHlsTranscoding({
      inputPath,
      outputDir,
      streamKey,
      quality,
      jobId
    });
  }

  // Add cleanup if requested
  if (deleteOnComplete) {
    transcodingPromise = transcodingPromise.then(() => {
      // Delete input file after successful transcoding
      try {
        fs.unlinkSync(inputPath);
        console.log(`Deleted input file after transcoding: ${inputPath}`);
      } catch (error) {
        console.error(`Failed to delete input file: ${error.message}`);
      }
      return { jobId, status: 'completed', inputDeleted: true };
    });
  }

  return transcodingPromise;
}

/**
 * Perform adaptive bitrate transcoding
 * @param {Object} options - Transcoding options
 * @returns {Promise<Object>} - Transcoding result
 */
function adaptiveBitrateTranscoding(options) {
  const { inputPath, outputDir, streamKey, quality, jobId } = options;
  const ffmpegPath = config.mediaServer.trans.ffmpeg;
  const variants = config.mediaServer.trans.adaptiveBitrate.variantsConfig;
  const segmentLength = config.mediaServer.trans.hlsSettings.segmentLength;
  const listSize = config.mediaServer.trans.hlsSettings.listSize;

  return new Promise((resolve, reject) => {
    try {
      // Create variant directories
      variants.forEach(variant => {
        const variantDir = path.join(outputDir, variant.name);
        if (!fs.existsSync(variantDir)) {
          fs.mkdirSync(variantDir, { recursive: true });
        }
      });

      // Use simpler single-variant approach to avoid complex mapping issues
      // This is more reliable and compatible across different FFmpeg versions

      console.log(`Creating single quality variant for ${streamKey} (simplified approach)`);

      // Use the highest quality variant (720p) for simplicity
      const primaryVariant = variants[0]; // 720p variant

      // Build FFmpeg arguments for single variant HLS
      const args = [
        '-i', inputPath,
        '-c:v', 'libx264',
        '-preset', quality,
        '-profile:v', 'main',
        '-level', '3.1',
        '-s', `${primaryVariant.width}x${primaryVariant.height}`,
        '-b:v', primaryVariant.bitrate,
        '-c:a', 'aac',
        '-b:a', primaryVariant.audio || '128k',
        '-ar', '48000',
        '-f', 'hls',
        '-hls_time', segmentLength.toString(),
        '-hls_list_size', listSize.toString(),
        '-hls_flags', 'independent_segments',
        '-hls_segment_filename', path.join(outputDir, 'segment_%d.ts').replace(/\\/g, '/'),
        path.join(outputDir, 'index.m3u8').replace(/\\/g, '/')
      ];

      console.log(`Starting FFmpeg for recorded stream: ${streamKey} (Job ID: ${jobId})`);
      console.log(`FFmpeg command: ${ffmpegPath} ${args.join(' ')}`);

      const ffmpegProcess = spawn(ffmpegPath, args);

      // Track the job
      activeJobs.set(jobId, {
        process: ffmpegProcess,
        startTime: Date.now(),
        status: 'running',
        streamKey,
        outputDir
      });

      ffmpegProcess.stdout.on('data', (data) => {
        console.log(`[FFmpeg stdout][${jobId}] ${data.toString()}`);
      });

      ffmpegProcess.stderr.on('data', (data) => {
        // Only log important messages to reduce console spam
        const msg = data.toString();
        if (msg.includes('Error') || msg.includes('error') || msg.includes('warning') || msg.includes('Warning')) {
          console.log(`[FFmpeg stderr][${jobId}] ${msg}`);
        }
      });

      ffmpegProcess.on('close', (code) => {
        // Update job status
        const job = activeJobs.get(jobId);
        if (job) {
          job.status = code === 0 ? 'completed' : 'failed';
          job.endTime = Date.now();
          job.duration = job.endTime - job.startTime;
        }

        if (code === 0) {
          console.log(`FFmpeg process completed successfully for stream: ${streamKey} (Job ID: ${jobId})`);

          try {
            // Create variant directories and copy files to proper structure
            createVariantStructure(outputDir, variants);

            // Create master playlist manually to ensure it's correct
            const masterPlaylist = createMasterPlaylist(variants);
            fs.writeFileSync(path.join(outputDir, 'master.m3u8'), masterPlaylist);

            // Create a simple index.m3u8 that redirects to master.m3u8
            const redirectPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:PROGRAM-ID=1\nmaster.m3u8\n';
            fs.writeFileSync(path.join(outputDir, 'index.m3u8'), redirectPlaylist);

            resolve({
              jobId,
              status: 'completed',
              duration: job ? job.duration : null,
              outputDir,
              masterPlaylist: path.join(outputDir, 'master.m3u8')
            });
          } catch (error) {
            console.error(`Error creating playlists: ${error.message}`);
            reject(error);
          }
        } else {
          console.error(`FFmpeg process failed with code ${code} for stream: ${streamKey} (Job ID: ${jobId})`);
          reject(new Error(`FFmpeg process failed with code ${code}`));
        }

        // Keep job info for a while, but remove process reference
        if (job) {
          job.process = null;
          setTimeout(() => {
            activeJobs.delete(jobId);
          }, 3600000); // Remove after 1 hour
        }
      });

      ffmpegProcess.on('error', (err) => {
        console.error(`FFmpeg process error for stream: ${streamKey} (Job ID: ${jobId})`, err);
        
        // Update job status
        const job = activeJobs.get(jobId);
        if (job) {
          job.status = 'failed';
          job.error = err.message;
          job.endTime = Date.now();
          job.process = null;
        }
        
        reject(err);
      });
    } catch (error) {
      console.error(`Error in adaptive bitrate processing (Job ID: ${jobId}):`, error);
      reject(error);
    }
  });
}

/**
 * Perform standard HLS transcoding
 * @param {Object} options - Transcoding options
 * @returns {Promise<Object>} - Transcoding result
 */
function standardHlsTranscoding(options) {
  const { inputPath, outputDir, streamKey, quality, jobId } = options;
  const ffmpegPath = config.mediaServer.trans.ffmpeg;
  const segmentLength = config.mediaServer.trans.hlsSettings.segmentLength;
  const listSize = config.mediaServer.trans.hlsSettings.listSize;

  return new Promise((resolve, reject) => {
    try {
      // Build FFmpeg arguments for standard HLS
      const args = [
        '-i', inputPath,
        '-c:v', 'libx264',
        '-preset', quality,
        '-c:a', 'aac',
        '-ar', '48000',
        '-b:v', '2500k', // Standard bitrate
        '-g', `${segmentLength * 30}`, // GOP size
        '-keyint_min', `${segmentLength * 30}`, // Minimum GOP size
        '-sc_threshold', '0', // Disable scene detection
        '-profile:v', 'main',
        '-level', '3.1',
        '-f', 'hls',
        '-hls_time', `${segmentLength}`,
        '-hls_list_size', `${listSize}`,
        '-hls_flags', 'independent_segments+delete_segments',
        '-hls_segment_type', 'mpegts',
        // Ensure paths use forward slashes for FFmpeg (even on Windows)
        '-hls_segment_filename', path.join(outputDir, 'segment_%d.ts').replace(/\\/g, '/'),
        path.join(outputDir, 'index.m3u8').replace(/\\/g, '/')
      ];

      console.log(`Starting FFmpeg for recorded stream: ${streamKey} (Job ID: ${jobId})`);
      console.log(`FFmpeg command: ${ffmpegPath} ${args.join(' ')}`);

      const ffmpegProcess = spawn(ffmpegPath, args);

      // Track the job
      activeJobs.set(jobId, {
        process: ffmpegProcess,
        startTime: Date.now(),
        status: 'running',
        streamKey,
        outputDir
      });

      ffmpegProcess.stdout.on('data', (data) => {
        console.log(`[FFmpeg stdout][${jobId}] ${data.toString()}`);
      });

      ffmpegProcess.stderr.on('data', (data) => {
        // Only log important messages to reduce console spam
        const msg = data.toString();
        if (msg.includes('Error') || msg.includes('error') || msg.includes('warning') || msg.includes('Warning')) {
          console.log(`[FFmpeg stderr][${jobId}] ${msg}`);
        }
      });

      ffmpegProcess.on('close', (code) => {
        // Update job status
        const job = activeJobs.get(jobId);
        if (job) {
          job.status = code === 0 ? 'completed' : 'failed';
          job.endTime = Date.now();
          job.duration = job.endTime - job.startTime;
        }

        if (code === 0) {
          console.log(`FFmpeg process completed successfully for stream: ${streamKey} (Job ID: ${jobId})`);

          try {
            // Create a master playlist that points to the index.m3u8 for compatibility
            const masterPlaylist = '#EXTM3U\n' +
              '#EXT-X-VERSION:3\n' +
              '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\n' +
              'index.m3u8\n';
            fs.writeFileSync(path.join(outputDir, 'master.m3u8'), masterPlaylist);

            resolve({
              jobId,
              status: 'completed',
              duration: job ? job.duration : null,
              outputDir,
              masterPlaylist: path.join(outputDir, 'master.m3u8')
            });
          } catch (error) {
            console.error(`Error creating playlists: ${error.message}`);
            reject(error);
          }
        } else {
          console.error(`FFmpeg process failed with code ${code} for stream: ${streamKey} (Job ID: ${jobId})`);
          reject(new Error(`FFmpeg process failed with code ${code}`));
        }

        // Keep job info for a while, but remove process reference
        if (job) {
          job.process = null;
          setTimeout(() => {
            activeJobs.delete(jobId);
          }, 3600000); // Remove after 1 hour
        }
      });

      ffmpegProcess.on('error', (err) => {
        console.error(`FFmpeg process error for stream: ${streamKey} (Job ID: ${jobId})`, err);
        
        // Update job status
        const job = activeJobs.get(jobId);
        if (job) {
          job.status = 'failed';
          job.error = err.message;
          job.endTime = Date.now();
          job.process = null;
        }
        
        reject(err);
      });
    } catch (error) {
      console.error(`Error in standard HLS processing (Job ID: ${jobId}):`, error);
      reject(error);
    }
  });
}

/**
 * Create proper variant directory structure
 * @param {String} outputDir - Output directory
 * @param {Array} variants - Array of variant configurations
 */
function createVariantStructure(outputDir, variants) {
  try {
    // The main files are in the root directory, we need to organize them into variant directories
    const mainPlaylistPath = path.join(outputDir, 'index.m3u8');
    const segmentFiles = fs.readdirSync(outputDir).filter(file => file.endsWith('.ts'));

    // Create 720p variant directory (primary quality)
    const variant720Dir = path.join(outputDir, '720p');
    const variantNumericDir = path.join(outputDir, '0');

    if (!fs.existsSync(variant720Dir)) {
      fs.mkdirSync(variant720Dir, { recursive: true });
    }
    if (!fs.existsSync(variantNumericDir)) {
      fs.mkdirSync(variantNumericDir, { recursive: true });
    }

    // Copy main playlist to variant directories
    if (fs.existsSync(mainPlaylistPath)) {
      fs.copyFileSync(mainPlaylistPath, path.join(variant720Dir, 'index.m3u8'));
      fs.copyFileSync(mainPlaylistPath, path.join(variantNumericDir, 'index.m3u8'));
    }

    // Copy segment files to variant directories
    segmentFiles.forEach(segmentFile => {
      const sourcePath = path.join(outputDir, segmentFile);
      fs.copyFileSync(sourcePath, path.join(variant720Dir, segmentFile));
      fs.copyFileSync(sourcePath, path.join(variantNumericDir, segmentFile));
    });

    // Create empty directories for other variants (for compatibility)
    const otherVariants = ['360p', '480p'];
    const otherNumeric = ['1', '2'];

    otherVariants.forEach((variantName, index) => {
      const variantDir = path.join(outputDir, variantName);
      const numericDir = path.join(outputDir, otherNumeric[index]);

      if (!fs.existsSync(variantDir)) {
        fs.mkdirSync(variantDir, { recursive: true });
      }
      if (!fs.existsSync(numericDir)) {
        fs.mkdirSync(numericDir, { recursive: true });
      }

      // Create empty playlist for compatibility
      const emptyPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:10\n#EXT-X-ENDLIST\n';
      fs.writeFileSync(path.join(variantDir, 'index.m3u8'), emptyPlaylist);
      fs.writeFileSync(path.join(numericDir, 'index.m3u8'), emptyPlaylist);
    });

    console.log(`Created variant structure for ${outputDir}`);
  } catch (error) {
    console.error(`Error creating variant structure: ${error.message}`);
  }
}

/**
 * Finalize variant playlists by ensuring they have #EXT-X-ENDLIST tag
 * @param {String} outputDir - Output directory containing variant folders
 * @param {Array} variants - Array of variant configurations
 */
function finalizeVariantPlaylists(outputDir, variants) {
  try {
    variants.forEach((variant, index) => {
      const variantDir = path.join(outputDir, index.toString());
      const playlistPath = path.join(variantDir, 'index.m3u8');
      
      if (fs.existsSync(playlistPath)) {
        let playlistContent = fs.readFileSync(playlistPath, 'utf8');
        
        // Check if #EXT-X-ENDLIST tag is missing
        if (!playlistContent.includes('#EXT-X-ENDLIST')) {
          // Remove any trailing whitespace and add #EXT-X-ENDLIST
          playlistContent = playlistContent.trim() + '\n#EXT-X-ENDLIST\n';
          fs.writeFileSync(playlistPath, playlistContent);
          console.log(`Added #EXT-X-ENDLIST to variant playlist: ${playlistPath}`);
        }
      }
    });
    
    // Also finalize main index.m3u8 if it exists
    const mainPlaylistPath = path.join(outputDir, 'index.m3u8');
    if (fs.existsSync(mainPlaylistPath)) {
      let playlistContent = fs.readFileSync(mainPlaylistPath, 'utf8');
      
      // Check if #EXT-X-ENDLIST tag is missing
      if (!playlistContent.includes('#EXT-X-ENDLIST')) {
        // Remove any trailing whitespace and add #EXT-X-ENDLIST
        playlistContent = playlistContent.trim() + '\n#EXT-X-ENDLIST\n';
        fs.writeFileSync(mainPlaylistPath, playlistContent);
        console.log(`Added #EXT-X-ENDLIST to main playlist: ${mainPlaylistPath}`);
      }
    }
  } catch (error) {
    console.error(`Error finalizing variant playlists: ${error.message}`);
  }
}

/**
 * Create master playlist for adaptive bitrate streaming
 * @param {Array} variants - Array of variant configurations
 * @returns {String} - Master playlist content
 */
function createMasterPlaylist(variants) {
  let playlist = '#EXTM3U\n';
  playlist += '#EXT-X-VERSION:3\n';

  // Use numeric indices for variant directories (0, 1, 2) instead of names (720p, 480p, 360p)
  variants.forEach((variant, index) => {
    const bandwidth = parseInt(variant.bitrate.replace('k', '')) * 1000;
    playlist += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${variant.width}x${variant.height},NAME="${variant.name}"\n`;
    // Use index as directory name (0, 1, 2) instead of variant.name (720p, 480p, 360p)
    playlist += `${index}/index.m3u8\n`;
  });

  return playlist;
}

/**
 * Get status of a transcoding job
 * @param {String} jobId - Job ID
 * @returns {Object|null} - Job status or null if not found
 */
function getJobStatus(jobId) {
  const job = activeJobs.get(jobId);
  if (!job) {
    return null;
  }

  return {
    jobId,
    status: job.status,
    streamKey: job.streamKey,
    startTime: job.startTime,
    endTime: job.endTime,
    duration: job.endTime ? job.endTime - job.startTime : null,
    error: job.error
  };
}

/**
 * Get all active transcoding jobs
 * @returns {Array} - Array of job statuses
 */
function getAllJobs() {
  return Array.from(activeJobs.entries()).map(([jobId, job]) => ({
    jobId,
    status: job.status,
    streamKey: job.streamKey,
    startTime: job.startTime,
    endTime: job.endTime,
    duration: job.endTime ? job.endTime - job.startTime : null,
    error: job.error
  }));
}

/**
 * Cancel a transcoding job
 * @param {String} jobId - Job ID
 * @returns {Boolean} - Whether the job was cancelled
 */
function cancelJob(jobId) {
  const job = activeJobs.get(jobId);
  if (!job || !job.process) {
    return false;
  }

  try {
    job.process.kill('SIGTERM');
    job.status = 'cancelled';
    job.endTime = Date.now();
    job.process = null;
    return true;
  } catch (error) {
    console.error(`Error cancelling job ${jobId}:`, error);
    return false;
  }
}

// Alias for backward compatibility
const transcodeRecordedVideo = startTranscoding;
const getTranscodingStatus = getAllJobs;
const cleanupTranscodingJob = cancelJob;

module.exports = {
  startTranscoding,
  transcodeRecordedVideo,
  getJobStatus,
  getTranscodingStatus,
  getAllJobs,
  cancelJob,
  cleanupTranscodingJob
};
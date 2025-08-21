/**
 * Transcoding Manager
 * Manages FFmpeg transcoding processes for adaptive bitrate streaming
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const gracefulShutdown = require('./graceful-shutdown');

// Store active transcoding processes
const activeTranscodings = {};

/**
 * Get FFmpeg command for adaptive bitrate transcoding
 * 
 * @param {String} streamKey - Stream key
 * @returns {Object} - FFmpeg command and arguments
 */
function getFFmpegCommand(streamKey) {
  const mediaRoot = config.mediaServer.http.mediaroot;
  const mediaServerHost = config.mediaServer.host;
  const inputPath = `rtmp://${mediaServerHost}:${config.mediaServer.rtmp.port}/live/${streamKey}`;
  const variants = config.mediaServer.trans.adaptiveBitrate.variantsConfig;
  const segmentLength = config.mediaServer.trans.hlsSettings.segmentLength;
  const listSize = config.mediaServer.trans.hlsSettings.listSize;
  
  // Base command
  const command = config.mediaServer.trans.ffmpeg;
  
  // Base arguments
  const args = [
    '-i', inputPath,
    '-c:a', 'aac',
    '-ar', '48000',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-g', `${segmentLength * 30}`, // GOP size = 2s * 30fps = 60 frames
    '-keyint_min', `${segmentLength * 30}`, // Minimum GOP size
    '-sc_threshold', '0', // Disable scene detection
    '-flags', '+cgop', // Closed GOP
    '-profile:v', 'main',
    '-level', '3.1',
    '-pix_fmt', 'yuv420p',
    '-hls_time', `${segmentLength}`,
    '-hls_list_size', `${listSize}`,
    '-hls_flags', 'delete_segments+independent_segments+split_by_time',
    '-hls_segment_type', 'mpegts',
    '-start_number', '0',
    '-hls_segment_filename', path.join(mediaRoot, 'live', streamKey, '%v', 'segment_%d.ts'),
    '-master_pl_name', 'master.m3u8',
    '-var_stream_map', generateStreamMap(variants.length),
    '-f', 'hls'
  ];
  
  // Add variant-specific arguments
  variants.forEach((variant, index) => {
    // Video settings for this variant
    args.push(
      `-b:v:${index}`, variant.bitrate,
      `-maxrate:v:${index}`, `${parseInt(variant.bitrate) * 1.5}k`,
      `-bufsize:v:${index}`, `${parseInt(variant.bitrate) * 2}k`,
      `-s:v:${index}`, `${variant.width}x${variant.height}`,
      `-b:a:${index}`, variant.audio
    );
    
    // Create output directory for this variant
    const variantDir = path.join(mediaRoot, 'live', streamKey, variant.name);
    if (!fs.existsSync(variantDir)) {
      fs.mkdirSync(variantDir, { recursive: true });
    }
  });
  
  // Add output path for each variant
  variants.forEach((variant) => {
    args.push(path.join(mediaRoot, 'live', streamKey, variant.name, 'index.m3u8'));
  });
  
  return { command, args };
}

/**
 * Generate stream map for FFmpeg command
 * 
 * @param {Number} variantCount - Number of variants
 * @returns {String} - Stream map string
 */
function generateStreamMap(variantCount) {
  let streamMap = '';
  for (let i = 0; i < variantCount; i++) {
    streamMap += `v:0,a:0 `;
  }
  return streamMap.trim();
}

/**
 * Start transcoding for a stream
 * 
 * @param {String} streamKey - Stream key
 * @returns {Object} - Transcoding info
 */
function startTranscoding(streamKey) {
  // Check if already transcoding
  if (activeTranscodings[streamKey]) {
    console.log(`Already transcoding stream: ${streamKey}`);
    return activeTranscodings[streamKey];
  }
  
  console.log(`Starting adaptive bitrate transcoding for stream: ${streamKey}`);
  
  // Get FFmpeg command
  const { command, args } = getFFmpegCommand(streamKey);
  
  // Create master playlist directory if it doesn't exist
  const mediaRoot = config.mediaServer.http.mediaroot;
  const masterDir = path.join(mediaRoot, 'live', streamKey);
  if (!fs.existsSync(masterDir)) {
    fs.mkdirSync(masterDir, { recursive: true });
  }
  
  // Start FFmpeg process
  const ffmpegProcess = spawn(command, args, {
    detached: false,
    shell: false
  });
  
  // Store process info
  const transcodingInfo = {
    streamKey,
    process: ffmpegProcess,
    startTime: new Date(),
    variants: config.mediaServer.trans.adaptiveBitrate.variantsConfig,
    status: 'running'
  };
  
  activeTranscodings[streamKey] = transcodingInfo;
  
  // Register with graceful shutdown
  gracefulShutdown.registerTranscodingProcess(streamKey, ffmpegProcess);
  
  // Handle process events
  ffmpegProcess.stdout.on('data', (data) => {
    // FFmpeg outputs to stderr, not stdout, so this is rarely used
  });
  
  ffmpegProcess.stderr.on('data', (data) => {
    // Uncomment for verbose FFmpeg logging
    // console.log(`FFmpeg [${streamKey}]: ${data.toString()}`);
  });
  
  ffmpegProcess.on('close', (code) => {
    console.log(`Transcoding process for ${streamKey} exited with code ${code}`);
    
    // Clean up
    if (activeTranscodings[streamKey]) {
      activeTranscodings[streamKey].status = 'stopped';
      delete activeTranscodings[streamKey];
    }
    
    // Unregister from graceful shutdown
    gracefulShutdown.unregisterTranscodingProcess(streamKey);
  });
  
  ffmpegProcess.on('error', (err) => {
    console.error(`Error in transcoding process for ${streamKey}:`, err);
    
    // Clean up
    if (activeTranscodings[streamKey]) {
      activeTranscodings[streamKey].status = 'error';
      delete activeTranscodings[streamKey];
    }
    
    // Unregister from graceful shutdown
    gracefulShutdown.unregisterTranscodingProcess(streamKey);
  });
  
  return transcodingInfo;
}

/**
 * Stop transcoding for a stream
 * 
 * @param {String} streamKey - Stream key
 * @returns {Boolean} - Whether the transcoding was stopped
 */
function stopTranscoding(streamKey) {
  if (!activeTranscodings[streamKey]) {
    console.log(`No active transcoding for stream: ${streamKey}`);
    return false;
  }
  
  console.log(`Stopping transcoding for stream: ${streamKey}`);
  
  try {
    // Send SIGTERM to allow FFmpeg to finish the current segment
    activeTranscodings[streamKey].process.kill('SIGTERM');
    activeTranscodings[streamKey].status = 'stopping';
    
    // Unregister from graceful shutdown (it will be unregistered in the close event handler too)
    gracefulShutdown.unregisterTranscodingProcess(streamKey);
    
    return true;
  } catch (error) {
    console.error(`Error stopping transcoding for ${streamKey}:`, error);
    return false;
  }
}

/**
 * Get all active transcodings
 * 
 * @returns {Object} - Active transcodings
 */
function getActiveTranscodings() {
  return activeTranscodings;
}

/**
 * Get transcoding info for a stream
 * 
 * @param {String} streamKey - Stream key
 * @returns {Object|null} - Transcoding info or null if not transcoding
 */
function getTranscodingInfo(streamKey) {
  return activeTranscodings[streamKey] || null;
}

/**
 * Check if a stream is being transcoded
 * 
 * @param {String} streamKey - Stream key
 * @returns {Boolean} - Whether the stream is being transcoded
 */
function isTranscoding(streamKey) {
  return !!activeTranscodings[streamKey];
}

/**
 * Get the master playlist URL for a stream
 * 
 * @param {String} streamKey - Stream key
 * @returns {String} - Master playlist URL
 */
function getMasterPlaylistUrl(streamKey) {
  const httpPort = config.mediaServer.http.port;
  const mediaServerHost = config.mediaServer.host;
  return `http://${mediaServerHost}:${httpPort}/live/${streamKey}/master.m3u8`;
}

/**
 * Get the variant playlist URL for a stream
 * 
 * @param {String} streamKey - Stream key
 * @param {String} variantName - Variant name
 * @returns {String} - Variant playlist URL
 */
function getVariantPlaylistUrl(streamKey, variantName) {
  const httpPort = config.mediaServer.http.port;
  const mediaServerHost = config.mediaServer.host;
  return `http://${mediaServerHost}:${httpPort}/live/${streamKey}/${variantName}/index.m3u8`;
}

/**
 * Clean up all transcodings
 * Used during shutdown
 */
function cleanupAllTranscodings() {
  const streamKeys = Object.keys(activeTranscodings);
  
  if (streamKeys.length === 0) {
    console.log('No active transcodings to clean up');
    return;
  }
  
  console.log(`Cleaning up ${streamKeys.length} active transcodings...`);
  
  for (const streamKey of streamKeys) {
    stopTranscoding(streamKey);
  }
}

// Register cleanup task with graceful shutdown
gracefulShutdown.registerCleanupTask(cleanupAllTranscodings, 'Cleanup all transcodings');

module.exports = {
  startTranscoding,
  stopTranscoding,
  getActiveTranscodings,
  getTranscodingInfo,
  isTranscoding,
  getMasterPlaylistUrl,
  getVariantPlaylistUrl,
  cleanupAllTranscodings
}; 
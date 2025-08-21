/**
 * Transcoding utilities for adaptive bitrate HLS streaming
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const config = require('../config');

/**
 * Builds FFmpeg command arguments for multi-bitrate HLS transcoding
 * 
 * @param {String} inputPath - Input RTMP stream URL
 * @param {String} outputFolder - Base output folder for HLS segments
 * @param {String} streamKey - Stream key for folder naming
 * @returns {Array} - Array of FFmpeg command arguments
 */
function buildAdaptiveBitrateArgs(inputPath, outputFolder, streamKey) {
  const { segmentLength, listSize, cleanup } = config.mediaServer.trans.hlsSettings;
  const { variantsConfig } = config.mediaServer.trans.adaptiveBitrate;
  
  // Create base folder for the stream
  const streamFolder = path.join(outputFolder, streamKey);
  
  if (!fs.existsSync(streamFolder)) {
    fs.mkdirSync(streamFolder, { recursive: true });
  }
  
  // Base arguments for input stream
  const args = [
    '-i', inputPath,             // Input stream URL
    '-c:a', 'aac',               // Audio codec
    '-ar', '48000',              // Audio sample rate
    '-c:v', 'libx264',           // Video codec
    '-preset', 'veryfast',       // Encoding preset (prioritize speed for live streaming)
    '-g', (segmentLength * 30),  // GOP size (30fps * segment length)
    
    // Force keyframes at segment boundaries for clean cutting
    '-force_key_frames', `expr:gte(t,n_forced*${segmentLength})`,
    
    // Common settings for all variants
    '-sc_threshold', '0',        // Disable scene detection to ensure consistent keyframes
    '-tune', 'zerolatency',      // Reduce latency
    '-profile:v', 'main',        // H.264 profile
    '-level', '3.1',             // H.264 level
    '-hls_time', segmentLength.toString(),         // Segment duration in seconds
    '-hls_list_size', listSize.toString(),         // Number of segments to keep in playlist
    '-hls_delete_threshold', '1',                  // Number of old segments to delete at once
    '-hls_flags', cleanup ? 'delete_segments+independent_segments' : 'independent_segments',
    '-hls_allow_cache', '0',                       // Disable client caching
    '-hls_segment_type', 'mpegts',                 // Segment file format
    '-start_number', '0',                          // Start segment numbering at 0
    '-max_muxing_queue_size', '1024',              // Prevent muxing queue warnings
  ];
  
  // Add each bitrate variant
  variantsConfig.forEach((variant) => {
    // Create variant folder
    const variantFolder = path.join(streamFolder, variant.name);
    if (!fs.existsSync(variantFolder)) {
      fs.mkdirSync(variantFolder, { recursive: true });
    }
    
    // Add video filter for scaling
    args.push('-vf', `scale=w=${variant.width}:h=${variant.height}:force_original_aspect_ratio=decrease`);
    
    // Add bitrate settings
    args.push('-b:v', variant.bitrate);
    args.push('-maxrate', variant.bitrate);
    args.push('-bufsize', variant.bitrate);
    
    // Add audio bitrate
    args.push('-b:a', variant.audio);
    
    // Add output path
    args.push('-hls_segment_filename', path.join(variantFolder, 'segment_%03d.ts'));
    args.push(path.join(variantFolder, 'index.m3u8'));
    
    // Add map to use the same input for the next variant
    args.push('-map', '0');
  });
  
  return args;
}

/**
 * Creates a master playlist for multi-bitrate HLS streaming
 * 
 * @param {String} outputFolder - Base output folder for HLS segments
 * @param {String} streamKey - Stream key for folder naming
 * @returns {String} - Path to the master playlist
 */
function createMasterPlaylist(outputFolder, streamKey) {
  const { variantsConfig } = config.mediaServer.trans.adaptiveBitrate;
  const streamFolder = path.join(outputFolder, streamKey);
  const masterPlaylistPath = path.join(streamFolder, 'master.m3u8');
  
  // Ensure the stream folder exists
  if (!fs.existsSync(streamFolder)) {
    fs.mkdirSync(streamFolder, { recursive: true });
  }
  
  // M3U8 header
  let content = '#EXTM3U\n';
  content += '#EXT-X-VERSION:3\n';
  
  // Add each variant
  variantsConfig.forEach((variant) => {
    // Parse the bitrate string to get the numeric value (e.g., '2500k' -> 2500000)
    const bitrateValue = parseInt(variant.bitrate) * 1000;
    
    content += `#EXT-X-STREAM-INF:BANDWIDTH=${bitrateValue},RESOLUTION=${variant.width}x${variant.height}\n`;
    content += `${variant.name}/index.m3u8\n`;
  });
  
  // Write the master playlist
  fs.writeFileSync(masterPlaylistPath, content);
  
  return masterPlaylistPath;
}

/**
 * Starts FFmpeg transcoding process for adaptive bitrate HLS
 * 
 * @param {String} inputPath - Input RTMP stream URL
 * @param {String} outputFolder - Base output folder for HLS segments
 * @param {String} streamKey - Stream key for folder naming
 * @returns {Object} - FFmpeg process and master playlist path
 */
function startTranscoding(inputPath, outputFolder, streamKey) {
  // Ensure output folder exists
  if (!fs.existsSync(outputFolder)) {
    fs.mkdirSync(outputFolder, { recursive: true });
  }
  
  // Build FFmpeg arguments
  const args = buildAdaptiveBitrateArgs(inputPath, outputFolder, streamKey);
  
  // Create master playlist
  const masterPlaylistPath = createMasterPlaylist(outputFolder, streamKey);
  
  // Start FFmpeg process
  console.log(`Starting FFmpeg for stream: ${streamKey}`);
  console.log(`FFmpeg command: ${config.mediaServer.trans.ffmpeg} ${args.join(' ')}`);
  
  const ffmpegProcess = spawn(config.mediaServer.trans.ffmpeg, args, {
    detached: true,
    stdio: 'pipe'
  });
  
  // Handle process events
  ffmpegProcess.stdout.on('data', (data) => {
    console.log(`[FFmpeg stdout] ${data.toString()}`);
  });
  
  ffmpegProcess.stderr.on('data', (data) => {
    console.log(`[FFmpeg stderr] ${data.toString()}`);
  });
  
  ffmpegProcess.on('close', (code) => {
    console.log(`FFmpeg process exited with code ${code}`);
  });
  
  return {
    process: ffmpegProcess,
    masterPlaylistPath
  };
}

/**
 * Stops FFmpeg transcoding process
 * 
 * @param {Object} ffmpegProcess - FFmpeg process to stop
 */
function stopTranscoding(ffmpegProcess) {
  if (ffmpegProcess && !ffmpegProcess.killed) {
    ffmpegProcess.kill('SIGINT');
    console.log('FFmpeg process stopped');
  }
}

module.exports = {
  buildAdaptiveBitrateArgs,
  createMasterPlaylist,
  startTranscoding,
  stopTranscoding
}; 
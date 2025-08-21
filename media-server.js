/**
 * Superbuzz Media Server
 * Uses Node-Media-Server to provide RTMP ingestion and HLS/DASH playback
 * Fixed version with improved error handling
 */

const NodeMediaServer = require('node-media-server');
const fs = require('fs');
const path = require('path');
const { spawn, exec } = require('child_process');
const http = require('http');
const mongoose = require('mongoose');
// const colors = require('colors'); // Temporarily disabled
const config = require('./config'); // Import centralized configuration
const {
  updateStreamStatus
} = require('./utils/auth');
const Stream = require('./Models/stream/stream.model'); // Import Stream model for database checks
const transcodingManager = require('./utils/transcoding-manager');
const HLSUploader = require('./uploader');
const metrics = require('./utils/metrics');
const healthCheck = require('./utils/health-check');
const shutdownHandler = require('./utils/shutdown-handler');
const { scheduleCleanup } = require('./utils/upload-cleanup');

console.log('Starting Superbuzz Media Server...');

// Check FFmpeg installation
function checkFFmpegInstallation() {
  return new Promise((resolve, reject) => {
    const ffmpegPath = config.mediaServer.trans.ffmpeg;
    console.log(`🔍 Checking FFmpeg at: ${ffmpegPath}`);

    // For Windows, handle paths with spaces properly
    const command = process.platform === 'win32'
      ? `"${ffmpegPath}" -version`
      : `${ffmpegPath} -version`;

    exec(command, (error, stdout, stderr) => {
      if (error) {
        console.error(`❌ FFmpeg not found at: ${ffmpegPath}`);
        console.error(`Error: ${error.message}`);

        // Try system FFmpeg as fallback
        const systemCommand = process.platform === 'win32' ? 'ffmpeg.exe -version' : 'ffmpeg -version';
        exec(systemCommand, (sysError, sysStdout, sysStderr) => {
          if (sysError) {
            console.error('❌ System FFmpeg also not found');
            console.error('Please install FFmpeg or update FFMPEG_PATH in .env');

            if (process.platform === 'win32') {
              console.error('For Windows: Download FFmpeg from https://ffmpeg.org/download.html');
              console.error('Or use the included FFmpeg in the ffmpeg/ directory');
            } else {
              console.error('For Linux: sudo apt install ffmpeg (Ubuntu/Debian)');
              console.error('For CentOS/RHEL: sudo yum install ffmpeg');
            }

            reject(new Error('FFmpeg not found'));
          } else {
            console.log('✅ System FFmpeg found, updating config...');
            config.mediaServer.trans.ffmpeg = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
            resolve(sysStdout);
          }
        });
      } else {
        console.log(`✅ FFmpeg found: ${ffmpegPath}`);
        console.log(`Version: ${stdout.split('\n')[0]}`);
        resolve(stdout);
      }
    });
  });
}

// Connect to MongoDB for database operations
console.log("Connecting to MongoDB:", config.mongodb.uri);

// Set mongoose connection options
const mongooseOptions = {
  serverSelectionTimeoutMS: 5000, // 5 second timeout
  socketTimeoutMS: 45000,
  bufferCommands: false
};

// Check FFmpeg before starting
checkFFmpegInstallation()
  .then(() => {
    // FFmpeg is available, proceed with MongoDB connection
    mongoose.connect(config.mongodb.uri, mongooseOptions)
      .then(() => {
        console.log("MongoDB connected for Media Server");
        initializeMediaServer();
      })
      .catch((error) => {
        console.error(`MongoDB connection error: ${error.message}`);
        console.log("Starting Media Server without database connection (limited functionality)");
        initializeMediaServer();
      });
  })
  .catch((error) => {
    console.error('❌ Cannot start media server without FFmpeg');
    console.error('');
    console.error('🔧 INSTALLATION REQUIRED:');
    console.error('');
    if (process.platform === 'linux') {
      console.error('For Ubuntu/Debian:');
      console.error('  sudo apt update && sudo apt install ffmpeg');
      console.error('');
      console.error('For CentOS/RHEL/Amazon Linux:');
      console.error('  sudo yum install epel-release');
      console.error('  sudo yum install ffmpeg');
      console.error('');
      console.error('For newer CentOS/RHEL (8+):');
      console.error('  sudo dnf install ffmpeg');
    } else if (process.platform === 'darwin') {
      console.error('For macOS:');
      console.error('  brew install ffmpeg');
    } else {
      console.error('Please install FFmpeg for your system');
      console.error('Download from: https://ffmpeg.org/download.html');
    }
    console.error('');
    console.error('After installation, restart the application.');
    process.exit(1);
  });

function initializeMediaServer() {

// Create necessary directories if they don't exist
const mediaRoot = config.mediaServer.http.mediaroot;
const hlsDir = path.join(mediaRoot, 'hls');
const liveDir = path.join(mediaRoot, 'live');

// Ensure directories exist
[mediaRoot, hlsDir, liveDir].forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    console.log(`Created directory: ${dir}`);
  }
});

// Create a basic HTTP server to serve static files
const staticFileServer = http.createServer(async (req, res) => {
  // Simple static file server for media files
  let filePath = '.' + req.url;
  
  // Default index response
  if (filePath === './') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<h1>Superbuzz Media Server</h1><p>API is running.</p>');
    return;
  }
  
  // Set CORS headers for ALL responses
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
  
  // Handle OPTIONS request for CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400'
    });
    res.end();
    return;
  }
  
  // Special handling for recorded video requests
  if (req.url.includes('/recorded/')) {
    await handleRecordedVideoRequest(req, res);
    return;
  }
  
  // Handle HLS stream requests
  if (req.url.includes('/live/') && (req.url.includes('.m3u8') || req.url.includes('.ts'))) {
    // Serve the file directly
    const hlsFilePath = path.join(mediaRoot, req.url);
    console.log(`Serving HLS file directly: ${hlsFilePath}`);
    
    // Check if file exists
    fs.access(hlsFilePath, fs.constants.R_OK, (err) => {
      if (err) {
        console.log(`HLS file not found: ${hlsFilePath}`);
        res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
        res.end(`File not found: ${req.url}`);
        return;
      }
      
      // Set content type
      let contentType = 'application/octet-stream';
      if (req.url.endsWith('.m3u8')) {
        contentType = 'application/vnd.apple.mpegurl';
      } else if (req.url.endsWith('.ts')) {
        contentType = 'video/mp2t';
      }
      
      // Stream the file
      const fileStream = fs.createReadStream(hlsFilePath);
      res.writeHead(200, { 
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*'
      });
      fileStream.pipe(res);
      
      // Handle errors
      fileStream.on('error', (error) => {
        console.error(`Error streaming file ${hlsFilePath}:`, error);
        res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
        res.end(`Error streaming file: ${error.message}`);
      });
    });
    
    return;
  }

  // Map file extensions to content types
  const extToContentType = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.m3u8': 'application/vnd.apple.mpegurl',
    '.ts': 'video/mp2t'
  };
  
  // Get file extension
  const extname = path.extname(filePath).toLowerCase();
  const contentType = extToContentType[extname] || 'text/plain';
  
  // Check if file exists
  fs.readFile(filePath, (error, content) => {
    if (error) {
      if (error.code === 'ENOENT') {
        // File not found, try looking in the media directory for streaming files
        const hlsFilePath = path.join(mediaRoot, req.url);
        fs.readFile(hlsFilePath, (hlsError, hlsContent) => {
          if (hlsError) {
            res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
            res.end('File not found: ' + req.url);
          } else {
            res.writeHead(200, { 
              'Content-Type': contentType,
              'Access-Control-Allow-Origin': '*'
            });
            res.end(hlsContent);
          }
        });
      } else {
        // Server error
        res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
        res.end('Server Error: ' + error.code);
      }
    } else {
      // Successful response
      res.writeHead(200, { 
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*'
      });
      res.end(content, 'utf-8');
    }
  });
});

/**
 * Handle recorded video requests with robust error handling and fallbacks
 * @param {http.IncomingMessage} req - HTTP request
 * @param {http.ServerResponse} res - HTTP response
 */
async function handleRecordedVideoRequest(req, res) {
  try {
    console.log(`Handling recorded video request: ${req.url}`);

    // Parse the URL to extract stream key and file type
    const urlParts = req.url.split('/');
    if (urlParts.length < 3) {
      res.writeHead(400, { 'Access-Control-Allow-Origin': '*' });
      res.end('Invalid recorded video URL format');
      return;
    }

    const streamKey = urlParts[2]; // Extract stream key from URL
    console.log(`Requested stream key: ${streamKey}`);

    // Handle master playlist request
    if (req.url.endsWith('/master.m3u8')) {
      await serveRecordedMasterPlaylist(streamKey, res);
      return;
    }

    // Handle index.m3u8 in root directory
    if (req.url.endsWith('/index.m3u8') && urlParts.length === 4) {
      await serveRecordedIndexPlaylist(streamKey, res);
      return;
    }

    // Handle variant playlist or segment request
    if (urlParts.length >= 5) {
      const variantDir = urlParts[3]; // This could be "0", "1", "2" or "720p", "480p", "360p"
      const fileName = urlParts.slice(4).join('/'); // Everything after the variant directory

      await serveRecordedVariantFile(streamKey, variantDir, fileName, res);
      return;
    }

    // If we get here, it's an unknown format
    res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
    res.end(`File not found: ${req.url}`);

  } catch (error) {
    console.error(`Error handling recorded video request: ${error.message}`);
    res.writeHead(500, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });
    res.end('Internal server error');
  }
}

/**
 * Serve the master playlist for a recorded stream
 * @param {string} streamKey - Stream key
 * @param {http.ServerResponse} res - HTTP response
 */
async function serveRecordedMasterPlaylist(streamKey, res) {
  try {
    // Validate stream key format for security
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(streamKey)) {
      res.writeHead(400, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      });
      res.end('Invalid stream key format');
      return;
    }

    const mediaRoot = config.mediaServer.http.mediaroot;
    const recordedDir = path.join(mediaRoot, 'recorded', streamKey);
    const masterPlaylistPath = path.join(recordedDir, 'master.m3u8');

    console.log(`Looking for master playlist: ${masterPlaylistPath}`);

    // Check if master playlist exists (async)
    try {
      await fs.promises.access(masterPlaylistPath, fs.constants.R_OK);
      // Serve the existing master playlist with caching
      console.log(`Serving existing master playlist: ${masterPlaylistPath}`);
      serveFileWithCache(masterPlaylistPath, 'application/vnd.apple.mpegurl', res, 3);
      return;
    } catch (accessErr) {
      // Master playlist doesn't exist, continue to generate one
    }
    
    // Master playlist doesn't exist, try to generate one
    console.log(`Master playlist not found, generating one for: ${streamKey}`);

    try {
      // Check for variant directories (async)
      const dirents = await fs.promises.readdir(recordedDir, { withFileTypes: true });

      // Filter for directories
      const dirs = dirents
        .filter(dirent => dirent.isDirectory())
        .map(dirent => dirent.name);

      console.log(`Found directories: ${dirs.join(', ')}`);

      // Check for numeric directories (0, 1, 2)
      const numericDirs = dirs.filter(dir => !isNaN(parseInt(dir)));

      // Check for named directories (720p, 480p, 360p)
      const namedDirs = dirs.filter(dir => ['720p', '480p', '360p'].includes(dir));

      // Prefer numeric directories, fall back to named directories
      const variantDirs = numericDirs.length > 0 ? numericDirs : namedDirs;

      if (variantDirs.length === 0) {
        console.log(`No variant directories found for stream: ${streamKey}`);
        res.writeHead(404, {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache'
        });
        res.end('No variant directories found');
        return;
      }

      // Generate a master playlist
      let masterPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n';

      // Map directory names to resolutions and bandwidths
      const dirToResolution = {
        '0': { resolution: '1280x720', bandwidth: 2500000, name: '720p' },
        '1': { resolution: '854x480', bandwidth: 1000000, name: '480p' },
        '2': { resolution: '640x360', bandwidth: 500000, name: '360p' },
        '720p': { resolution: '1280x720', bandwidth: 2500000, name: '720p' },
        '480p': { resolution: '854x480', bandwidth: 1000000, name: '480p' },
        '360p': { resolution: '640x360', bandwidth: 500000, name: '360p' }
      };

      // Sort variant directories by quality (highest first)
      variantDirs.sort((a, b) => {
        const aInfo = dirToResolution[a];
        const bInfo = dirToResolution[b];
        return (bInfo?.bandwidth || 0) - (aInfo?.bandwidth || 0);
      });

      // Add entries for each variant
      variantDirs.forEach(dir => {
        const info = dirToResolution[dir] || {
          resolution: '1280x720',
          bandwidth: 2500000,
          name: dir
        };

        masterPlaylist += `#EXT-X-STREAM-INF:BANDWIDTH=${info.bandwidth},RESOLUTION=${info.resolution},NAME="${info.name}"\n`;
        masterPlaylist += `${dir}/index.m3u8\n`;
      });

      // Save the master playlist for future requests (async)
      try {
        await fs.promises.writeFile(masterPlaylistPath, masterPlaylist);
        console.log(`Created master playlist: ${masterPlaylistPath}`);
      } catch (writeErr) {
        console.error(`Error writing master playlist: ${writeErr.message}`);
        // Continue anyway to serve the generated playlist
      }

      // Serve the generated master playlist with caching
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3, s-maxage=2, stale-while-revalidate=60'
      });
      res.end(masterPlaylist);

    } catch (dirErr) {
      console.error(`Error reading recorded directory: ${dirErr.message}`);
      res.writeHead(500, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      });
      res.end('Error reading recorded directory');
    }

  } catch (error) {
    console.error(`Error serving master playlist for ${streamKey}:`, error);
    res.writeHead(500, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });
    res.end('Internal server error');
  }
}

/**
 * Serve the index playlist for a recorded stream
 * @param {string} streamKey - Stream key
 * @param {http.ServerResponse} res - HTTP response
 */
async function serveRecordedIndexPlaylist(streamKey, res) {
  try {
    // Validate stream key format for security
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(streamKey)) {
      res.writeHead(400, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      });
      res.end('Invalid stream key format');
      return;
    }

    const mediaRoot = config.mediaServer.http.mediaroot;
    const recordedDir = path.join(mediaRoot, 'recorded', streamKey);
    const indexPlaylistPath = path.join(recordedDir, 'index.m3u8');

    console.log(`Looking for index playlist: ${indexPlaylistPath}`);

    // Check if index playlist exists (async)
    try {
      await fs.promises.access(indexPlaylistPath, fs.constants.R_OK);
      // Serve the existing index playlist
      console.log(`Serving existing index playlist: ${indexPlaylistPath}`);
      serveFileWithCache(indexPlaylistPath, 'application/vnd.apple.mpegurl', res, 3);
      return;
    } catch (accessErr) {
      // Index playlist doesn't exist, create a redirect to master.m3u8
      console.log(`Index playlist not found, creating redirect to master.m3u8 for: ${streamKey}`);

      const redirectPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:PROGRAM-ID=1\nmaster.m3u8\n';

      // Save the index playlist for future requests (async)
      try {
        await fs.promises.writeFile(indexPlaylistPath, redirectPlaylist);
        console.log(`Created index playlist redirect: ${indexPlaylistPath}`);
      } catch (writeErr) {
        console.error(`Error writing index playlist: ${writeErr.message}`);
        // Continue anyway to serve the generated playlist
      }

      // Serve the generated index playlist
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3, s-maxage=2, stale-while-revalidate=60'
      });
      res.end(redirectPlaylist);
    }

  } catch (error) {
    console.error(`Error serving index playlist for ${streamKey}:`, error);
    res.writeHead(500, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });
    res.end('Internal server error');
  }
}

/**
 * Serve a variant file (playlist or segment) for a recorded stream
 * @param {string} streamKey - Stream key
 * @param {string} variantDir - Variant directory name
 * @param {string} fileName - File name
 * @param {http.ServerResponse} res - HTTP response
 */
async function serveRecordedVariantFile(streamKey, variantDir, fileName, res) {
  try {
    // Validate inputs for security
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(streamKey)) {
      res.writeHead(400, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      });
      res.end('Invalid stream key format');
      return;
    }

    if (!/^[a-zA-Z0-9_-]+$/.test(variantDir) || !/^[a-zA-Z0-9_.-]+$/.test(fileName)) {
      res.writeHead(400, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      });
      res.end('Invalid file path');
      return;
    }

    const mediaRoot = config.mediaServer.http.mediaroot;
    const recordedDir = path.join(mediaRoot, 'recorded', streamKey);

    // Check if the requested variant directory exists
    const variantPath = path.join(recordedDir, variantDir);

    console.log(`Looking for variant file: ${path.join(variantPath, fileName)}`);

    try {
      await fs.promises.access(variantPath, fs.constants.R_OK);

      // Variant directory exists, check for the file
      const filePath = path.join(variantPath, fileName);

      try {
        await fs.promises.access(filePath, fs.constants.R_OK);

        // File exists, serve it
        console.log(`Serving variant file: ${filePath}`);

        // Determine content type
        let contentType = 'application/octet-stream';
        let cacheTime = 3600; // Default cache time

        if (fileName.endsWith('.m3u8')) {
          contentType = 'application/vnd.apple.mpegurl';
          cacheTime = 3; // Short cache for playlists
        } else if (fileName.endsWith('.ts')) {
          contentType = 'video/mp2t';
          cacheTime = 86400; // Long cache for segments
        }

        serveFileWithCache(filePath, contentType, res, cacheTime);
        return;

      } catch (fileErr) {
        // File doesn't exist, try alternative variant directories
        console.log(`File not found: ${filePath}, trying alternatives`);
        await tryAlternativeVariants(streamKey, variantDir, fileName, res);
      }

    } catch (dirErr) {
      // Variant directory doesn't exist, try alternative variant directories
      console.log(`Variant directory not found: ${variantPath}, trying alternatives`);
      await tryAlternativeVariants(streamKey, variantDir, fileName, res);
    }

  } catch (error) {
    console.error(`Error serving variant file for ${streamKey}/${variantDir}/${fileName}:`, error);
    res.writeHead(500, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });
    res.end('Internal server error');
  }
}

/**
 * Try alternative variant directories for a file
 * @param {string} streamKey - Stream key
 * @param {string} originalVariant - Original variant directory name
 * @param {string} fileName - File name
 * @param {http.ServerResponse} res - HTTP response
 */
async function tryAlternativeVariants(streamKey, originalVariant, fileName, res) {
  try {
    const mediaRoot = config.mediaServer.http.mediaroot;
    const recordedDir = path.join(mediaRoot, 'recorded', streamKey);

    // Map between numeric and named variants
    const variantMap = {
      '0': '720p',
      '1': '480p',
      '2': '360p',
      '720p': '0',
      '480p': '1',
      '360p': '2'
    };
  
    // Get alternative variant
    const alternativeVariant = variantMap[originalVariant];

    if (alternativeVariant) {
      const alternativePath = path.join(recordedDir, alternativeVariant, fileName);
      console.log(`Trying alternative variant path: ${alternativePath}`);

      try {
        await fs.promises.access(alternativePath, fs.constants.R_OK);

        // Alternative file exists, serve it
        console.log(`Serving alternative variant file: ${alternativePath}`);

        // Determine content type
        let contentType = 'application/octet-stream';
        let cacheTime = 3600;

        if (fileName.endsWith('.m3u8')) {
          contentType = 'application/vnd.apple.mpegurl';
          cacheTime = 3;
        } else if (fileName.endsWith('.ts')) {
          contentType = 'video/mp2t';
          cacheTime = 86400;
        }

        serveFileWithCache(alternativePath, contentType, res, cacheTime);
        return;

      } catch (altErr) {
        // If the file is index.m3u8 and it doesn't exist, try to generate it
        if (fileName === 'index.m3u8') {
          await generateVariantPlaylist(streamKey, alternativeVariant, res);
          return;
        }

        // File not found in alternative variant either
        console.log(`File not found in alternative variant: ${alternativePath}`);
        res.writeHead(404, {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache'
        });
        res.end(`File not found: ${alternativePath}`);
      }
    } else {
      // No alternative variant mapping
      console.log(`No alternative variant mapping for: ${originalVariant}`);
      res.writeHead(404, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      });
      res.end(`Variant not found: ${originalVariant}`);
    }

  } catch (error) {
    console.error(`Error trying alternative variants for ${streamKey}/${originalVariant}/${fileName}:`, error);
    res.writeHead(500, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });
    res.end('Internal server error');
  }
}

/**
 * Generate a variant playlist
 * @param {string} streamKey - Stream key
 * @param {string} variantDir - Variant directory name
 * @param {http.ServerResponse} res - HTTP response
 */
async function generateVariantPlaylist(streamKey, variantDir, res) {
  try {
    const mediaRoot = config.mediaServer.http.mediaroot;
    const recordedDir = path.join(mediaRoot, 'recorded', streamKey);
    const variantPath = path.join(recordedDir, variantDir);

    console.log(`Generating variant playlist for: ${variantPath}`);

    // Check if the variant directory exists
    try {
      await fs.promises.access(variantPath, fs.constants.R_OK);
    } catch (err) {
      // Create the variant directory
      try {
        await fs.promises.mkdir(variantPath, { recursive: true });
        console.log(`Created variant directory: ${variantPath}`);
      } catch (mkdirErr) {
        console.error(`Error creating variant directory: ${mkdirErr.message}`);
        res.writeHead(500, {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache'
        });
        res.end('Error creating variant directory');
        return;
      }
    }

    // Check for segment files
    try {
      const files = await fs.promises.readdir(variantPath);

      // Filter for segment files
      const segmentFiles = files.filter(file => file.endsWith('.ts'));

      if (segmentFiles.length === 0) {
        // No segment files found, check alternative variant
        const alternativeVariant = variantDir === '0' ? '720p' :
                                  variantDir === '1' ? '480p' :
                                  variantDir === '2' ? '360p' :
                                  variantDir === '720p' ? '0' :
                                  variantDir === '480p' ? '1' :
                                  variantDir === '360p' ? '2' : null;
        
        if (alternativeVariant) {
          const alternativePath = path.join(recordedDir, alternativeVariant);

          try {
            const altFiles = await fs.promises.readdir(alternativePath);
            const altSegmentFiles = altFiles.filter(file => file.endsWith('.ts'));

            if (altSegmentFiles.length > 0) {
              // Copy segment files from alternative variant
              console.log(`Copying segment files from ${alternativeVariant} to ${variantDir}`);

              for (const file of altSegmentFiles) {
                const sourcePath = path.join(alternativePath, file);
                const targetPath = path.join(variantPath, file);

                try {
                  await fs.promises.copyFile(sourcePath, targetPath);
                } catch (copyErr) {
                  console.error(`Error copying segment file: ${copyErr.message}`);
                }
              }

              // Generate playlist from copied segments
              await generatePlaylistFromSegments(variantPath, altSegmentFiles, res);
            } else {
              // No segment files in alternative variant either
              await generateEmptyPlaylist(variantPath, res);
            }
          } catch (altReadErr) {
            // Alternative variant directory doesn't exist
            await generateEmptyPlaylist(variantPath, res);
          }
        } else {
          // No alternative variant
          await generateEmptyPlaylist(variantPath, res);
        }
      } else {
        // Generate playlist from existing segments
        await generatePlaylistFromSegments(variantPath, segmentFiles, res);
      }

    } catch (readErr) {
      console.error(`Error reading variant directory: ${readErr.message}`);
      res.writeHead(500, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      });
      res.end('Error reading variant directory');
    }

  } catch (error) {
    console.error(`Error generating variant playlist for ${streamKey}/${variantDir}:`, error);
    res.writeHead(500, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });
    res.end('Internal server error');
  }
}

/**
 * Generate a playlist from segment files
 * @param {string} variantPath - Path to variant directory
 * @param {Array<string>} segmentFiles - Array of segment file names
 * @param {http.ServerResponse} res - HTTP response
 */
async function generatePlaylistFromSegments(variantPath, segmentFiles, res) {
  try {
    console.log(`Generating playlist from ${segmentFiles.length} segments`);
  
  // Sort segment files by number
  segmentFiles.sort((a, b) => {
    const numA = parseInt(a.match(/segment_(\d+)\.ts/)[1]);
    const numB = parseInt(b.match(/segment_(\d+)\.ts/)[1]);
    return numA - numB;
  });
  
  // Generate playlist
  let playlist = '#EXTM3U\n';
  playlist += '#EXT-X-VERSION:3\n';
  playlist += '#EXT-X-TARGETDURATION:4\n';
  playlist += `#EXT-X-MEDIA-SEQUENCE:${segmentFiles.length > 10 ? segmentFiles.length - 10 : 0}\n`;
  playlist += '#EXT-X-INDEPENDENT-SEGMENTS\n';
  
  // Add the last 10 segments (or all if less than 10)
  const lastSegments = segmentFiles.slice(-10);
  
  lastSegments.forEach(segment => {
    playlist += '#EXTINF:4.0,\n';
    playlist += `${segment}\n`;
  });
  
  // Add end marker
  playlist += '#EXT-X-ENDLIST\n';
  
    // Save the playlist
    const playlistPath = path.join(variantPath, 'index.m3u8');

    try {
      await fs.promises.writeFile(playlistPath, playlist);
      console.log(`Created variant playlist: ${playlistPath}`);
    } catch (writeErr) {
      console.error(`Error writing variant playlist: ${writeErr.message}`);
      // Continue anyway to serve the generated playlist
    }

    // Serve the generated playlist
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3, s-maxage=2, stale-while-revalidate=60'
    });
    res.end(playlist);

  } catch (error) {
    console.error(`Error generating playlist from segments for ${variantPath}:`, error);
    res.writeHead(500, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });
    res.end('Internal server error');
  }
}

/**
 * Generate an empty playlist
 * @param {string} variantPath - Path to variant directory
 * @param {http.ServerResponse} res - HTTP response
 */
async function generateEmptyPlaylist(variantPath, res) {
  try {
    console.log(`Generating empty playlist for: ${variantPath}`);
  
  // Generate empty playlist
  const playlist = '#EXTM3U\n' +
    '#EXT-X-VERSION:3\n' +
    '#EXT-X-TARGETDURATION:4\n' +
    '#EXT-X-MEDIA-SEQUENCE:0\n' +
    '#EXT-X-INDEPENDENT-SEGMENTS\n' +
    '#EXT-X-ENDLIST\n';
  
    // Save the playlist
    const playlistPath = path.join(variantPath, 'index.m3u8');

    try {
      await fs.promises.writeFile(playlistPath, playlist);
      console.log(`Created empty variant playlist: ${playlistPath}`);
    } catch (writeErr) {
      console.error(`Error writing empty variant playlist: ${writeErr.message}`);
      // Continue anyway to serve the generated playlist
    }

    // Serve the generated playlist
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3, s-maxage=2, stale-while-revalidate=60'
    });
    res.end(playlist);

  } catch (error) {
    console.error(`Error generating empty playlist for ${variantPath}:`, error);
    res.writeHead(500, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });
    res.end('Internal server error');
  }
}

/**
 * Serve a file with proper content type
 * @param {string} filePath - Path to file
 * @param {string} contentType - Content type
 * @param {http.ServerResponse} res - HTTP response
 */
function serveFile(filePath, contentType, res) {
  const fileStream = fs.createReadStream(filePath);

  res.writeHead(200, {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'max-age=3600'
  });

  fileStream.pipe(res);

  fileStream.on('error', (error) => {
    console.error(`Error streaming file ${filePath}:`, error);
    res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
    res.end(`Error streaming file: ${error.message}`);
  });
}

/**
 * Serve a file with enhanced caching and performance optimizations
 * @param {string} filePath - Path to the file
 * @param {string} contentType - MIME type
 * @param {http.ServerResponse} res - HTTP response
 * @param {number} maxAge - Cache max age in seconds
 */
function serveFileWithCache(filePath, contentType, res, maxAge = 3600) {
  try {
    const stats = fs.statSync(filePath);
    const etag = `"${stats.mtime.getTime()}-${stats.size}"`;

    // Check if client has cached version
    if (res.req.headers['if-none-match'] === etag) {
      res.writeHead(304, {
        'Access-Control-Allow-Origin': '*',
        'ETag': etag
      });
      res.end();
      return;
    }

    // Determine cache control based on content type
    let cacheControl;
    if (contentType.includes('m3u8')) {
      // Playlists should have short cache times
      cacheControl = `public, max-age=${Math.min(maxAge, 3)}, s-maxage=2, stale-while-revalidate=60`;
    } else {
      // Segments can be cached longer
      cacheControl = `public, max-age=${maxAge}, immutable`;
    }

    const fileStream = fs.createReadStream(filePath);

    res.writeHead(200, {
      'Content-Type': contentType,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Range',
      'Cache-Control': cacheControl,
      'ETag': etag,
      'Last-Modified': stats.mtime.toUTCString(),
      'Content-Length': stats.size
    });

    fileStream.pipe(res);

    fileStream.on('error', (error) => {
      console.error(`Error streaming file ${filePath}:`, error);
      if (!res.headersSent) {
        res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
        res.end(`Error streaming file: ${error.message}`);
      }
    });
  } catch (error) {
    console.error(`Error serving file with cache ${filePath}:`, error);
    // Fallback to regular file serving
    serveFile(filePath, contentType, res);
  }
}

// Start static file server on port 8589 to handle recorded video requests
staticFileServer.listen(8589, () => {
  console.log(`Static file server running on http://${config.mediaServer.host}:8589`);
});

// Log the FFmpeg path being used
console.log(`Using FFmpeg from: ${config.mediaServer.trans.ffmpeg}`);
console.log(`RTMP Server will run on port: ${config.mediaServer.rtmp.port}`);
console.log(`HTTP Server will run on port: ${config.mediaServer.http.port}`);
console.log(`Media server host: ${config.mediaServer.host}`);

// Media server configuration
const serverConfig = {
  ...config.mediaServer,
  rtmp: {
    ...config.mediaServer.rtmp,
    port: config.mediaServer.rtmp.port,
    chunk_size: config.mediaServer.rtmp.chunk_size,
    gop_cache: config.mediaServer.rtmp.gop_cache,
    ping: config.mediaServer.rtmp.ping,
    ping_timeout: config.mediaServer.rtmp.ping_timeout,
    host: '0.0.0.0'
  },
  http: {
    ...config.mediaServer.http,
    port: 8590, // Node Media Server on port 8590 to avoid conflict with static server
    mediaroot: config.mediaServer.http.mediaroot,
    allow_origin: '*',
    host: '0.0.0.0',
    cors: {
      enabled: true,
      origin: '*',
      methods: 'GET,POST,PUT,DELETE,OPTIONS',
      allowedHeaders: 'Content-Type,X-Requested-With',
      credentials: true
    }
  },
  auth: {
    ...config.mediaServer.auth,
    publish: false, // Enable built-in auth for RTMP publishing
    play: false,
    api: true,
    api_user: config.mediaServer.auth.api_user,
    api_pass: config.mediaServer.auth.api_pass,
    secret: config.mediaServer.auth.secret
  }
};

// Create additional Express middleware for Node-Media-Server HTTP server
const nmsMiddleware = (req, res, next) => {
  // Set CORS headers for all responses
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length,Content-Range');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  
  // Handle OPTIONS request
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  // Debug logging for HLS requests
  if (req.url.includes('.m3u8') || req.url.includes('.ts')) {
    console.log(`HLS request to NMS: ${req.url}`);
  }

  // Enable directory listing for 'live' and 'recorded' paths
  if ((req.url.startsWith('/live') || req.url.startsWith('/recorded')) && !req.url.includes('.')) {
    const dirPath = path.join(mediaRoot, req.url);
    if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
      const files = fs.readdirSync(dirPath);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <h1>Directory listing for ${req.url}</h1>
        <ul>
          ${files.map(file => `<li><a href="${req.url}/${file}">${file}</a></li>`).join('')}
        </ul>
      `);
      return;
    }
  }

  // Add a custom handler for missing HLS files
  if (req.url.includes('.m3u8') || req.url.includes('.ts')) {
    const filePath = path.join(mediaRoot, req.url);
    console.log(`Checking for HLS file in NMS middleware: ${filePath}`);
    
    // Check if the file exists
    fs.access(filePath, fs.constants.F_OK, (err) => {
      if (err) {
        console.log(`HLS file not found in NMS middleware: ${filePath}`);
        
        // If m3u8 file doesn't exist and it's a live stream, create a default one
        if (req.url.endsWith('.m3u8') && req.url.includes('/live/')) {
          // Extract stream key
          const match = req.url.match(/\/live\/([^\/]+)\/index\.m3u8/);
          if (match) {
            const streamKey = match[1];
            
            // Ensure directory exists
            const streamDir = path.join(liveDir, streamKey);
            if (!fs.existsSync(streamDir)) {
              fs.mkdirSync(streamDir, { recursive: true });
              console.log(`Created stream directory for request: ${streamDir}`);
            }
            
            // Create a basic placeholder playlist
            const basicPlaylist = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n";
            fs.writeFileSync(filePath, basicPlaylist);
            console.log(`Created placeholder HLS playlist at ${filePath} for request`);
            
            // Attempt to start transcoding if it's not already running
            if (!transcodingProcesses.has(streamKey)) {
              console.log(`Starting transcoding for requested stream: ${streamKey}`);
              const streamPath = `/live/${streamKey}`;
              startDirectFFmpegTranscoding(streamKey, streamPath);
            }
            
            res.writeHead(200, { 
              'Content-Type': 'application/vnd.apple.mpegurl',
              'Access-Control-Allow-Origin': '*'
            });
            res.end(basicPlaylist);
            return;
          }
        }
        
        // For .ts segment files that don't exist yet
        if (req.url.endsWith('.ts')) {
          // Return an empty response with 404 for missing segments
          res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
          res.end();
          return;
        }
        
        // For other files, pass to next middleware
        next();
        return;
      }
      
      // File exists, serve it directly
      const contentType = req.url.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t';
      
      // Stream the file
      const fileStream = fs.createReadStream(filePath);
      res.writeHead(200, { 
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*'
      });
      
      fileStream.pipe(res);
      
      fileStream.on('error', (error) => {
        console.error(`Error streaming file in NMS middleware ${filePath}:`, error);
        res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
        res.end(`Error streaming file: ${error.message}`);
      });
    });
    
    return; // Important: stop middleware chain here
  }
  
  next();
};

// Track active streams and transcoding processes
const activeStreams = new Map();
const transcodingProcesses = new Map();

// Create and run the Node Media Server with config from our centralized config
const nms = new NodeMediaServer(serverConfig);

// Register middleware if supported
if (nms.nhs && typeof nms.nhs.use === 'function') {
  nms.nhs.use(nmsMiddleware);
  console.log('Added custom middleware to Node-Media-Server');
}

// Register NMS with shutdown handler
shutdownHandler.registerNMS(nms);

// Start the NMS server
nms.run();

// Start HLS uploader if S3 upload is enabled
const uploader = new HLSUploader();
if (config.aws.s3.uploadEnabled) {
  console.log('S3 upload is enabled. Starting HLS uploader...');
  uploader.start();
  
  // Register uploader with shutdown handler
  shutdownHandler.registerUploader(uploader);
  
  // Log uploader status periodically
  setInterval(() => {
    try {
      const stats = uploader.getStats();
      if (stats.uploadCount > 0) {
        console.log(`S3 Uploader: ${stats.uploadCount} files uploaded, ${stats.manifestsCount} manifests`);
        
        // Record upload metrics
        if (config.aws.cloudwatch.enabled) {
          metrics.recordUploaderQueueDepth(stats.pendingUploads);
        }
      }
    } catch (error) {
      console.error('Error checking uploader stats:', error);
    }
  }, 60000); // Log every minute
} else {
  console.log('S3 upload is disabled. Set AWS_UPLOAD_ENABLED=true to enable.');
}

// Setup health check monitoring
try {
  healthCheck.setNMSInstance(nms);
  healthCheck.setUploaderInstance(uploader);

  // Start periodic health check
  const healthCheckInterval = healthCheck.startPeriodicHealthCheck();

  // Register health check with shutdown handler
  shutdownHandler.registerHealthCheck(healthCheck);
} catch (error) {
  console.error('Error setting up health check:', error);
}

// Setup upload directory cleanup
if (process.env.CLEANUP_UPLOADS_ENABLED === 'true') {
  const cleanupHours = parseInt(process.env.CLEANUP_UPLOADS_AFTER_HOURS) || 24;
  console.log(`🧹 Upload cleanup enabled: files older than ${cleanupHours} hours will be removed`);
  scheduleCleanup(6, cleanupHours); // Run cleanup every 6 hours
} else {
  console.log('Upload cleanup is disabled. Set CLEANUP_UPLOADS_ENABLED=true to enable.');
}

// Register transcoding manager with shutdown handler
shutdownHandler.registerTranscodingManager(transcodingManager);

// Event Handlers
nms.on('preConnect', (id, args) => {
  console.log('[preConnect]', `id=${id} args=${JSON.stringify(args)}`);
  return true;
});

nms.on('postConnect', (id, args) => {
  console.log('[postConnect]', `id=${id} args=${JSON.stringify(args)}`);
});

nms.on('doneConnect', (id, args) => {
  console.log('[doneConnect]', `id=${id} args=${JSON.stringify(args)}`);
});

// Built-in authentication is now enabled (auth.publish: true)
// Custom prePublish handler disabled - NodeMediaServer handles authentication automatically
// The built-in auth uses 'sign' and 'expire' parameters instead of JWT tokens

// Optional: Add a simple prePublish handler for logging only (no authentication logic)
nms.on('prePublish', async (id, StreamPath, args) => {
  console.log('[prePublish] Built-in auth enabled - Stream publish attempt');
  console.log('[prePublish]', `id=${id}, StreamPath=${StreamPath}`);
  console.log('[prePublish]', `args:`, JSON.stringify(args, null, 2));

  // Built-in authentication will handle the actual auth logic
  // This handler is just for logging and monitoring
  return true; // Let built-in auth handle the decision
});

// Fix for postPublish handler
nms.on('postPublish', (id, StreamPath, args) => {
  console.log('[postPublish]', `id=${id} StreamPath=${StreamPath} args=${JSON.stringify(args)}`);
  
  try {
    // Extract stream key from the StreamPath
    const pathParts = StreamPath.split('/');
    if (pathParts.length < 3) {
      console.error(`Invalid StreamPath format: ${StreamPath}`);
      return;
    }
    
    const streamKeyWithParams = pathParts[2];
    const streamKey = streamKeyWithParams ? streamKeyWithParams.split('?')[0] : 'unknown';
    
    console.log(`Stream published with key: ${streamKey}`);
    
    // Start transcoding for the stream
    startDirectFFmpegTranscoding(streamKey, StreamPath);
    
    // Monitor segment creation to ensure playback works
    monitorSegmentCreation(streamKey);
    
    // Update stream status in database
    Stream.findOneAndUpdate(
      { streamKey: streamKey },
      { streamStatus: 'live' },
      { new: true }
    ).then(stream => {
      if (stream) {
        console.log(`Updated stream status to 'live' for key: ${streamKey}`);
      } else {
        console.log(`No stream found in database for key: ${streamKey}`);
      }
    }).catch(err => {
      console.error(`Error updating stream status: ${err.message}`);
    });
    
  } catch (error) {
    console.error(`Error in postPublish handler: ${error.message}`);
  }
});

nms.on('donePublish', async (id, StreamPath, args) => {
  try {
    console.log('[NodeEvent on donePublish]', `id=${id} StreamPath=${StreamPath} args=${JSON.stringify(args)}`);
    
    // Handle case where StreamPath might be undefined
    if (!StreamPath) {
      console.error('Error: StreamPath is undefined in donePublish');
      
      // Try to find the stream key from our active streams map
      let foundStreamKey = null;
      for (const [streamKey, stream] of activeStreams.entries()) {
        if (stream.id === id) {
          foundStreamKey = streamKey;
          StreamPath = stream.streamPath;
          console.log(`Recovered StreamPath from active streams: ${StreamPath}`);
          break;
        }
      }
      
      // If still no StreamPath, try fallback methods
      if (!StreamPath) {
        if (args && args.streamKey) {
          foundStreamKey = args.streamKey;
        } else if (args && args.stream) {
          foundStreamKey = args.stream;
        } else {
          foundStreamKey = 'unknown'; // Default fallback, was test123
        }
        
        StreamPath = `/live/${foundStreamKey}`;
        console.log(`Using fallback StreamPath: ${StreamPath}`);
      }
    }
    
    // Extract stream key from the StreamPath
    const pathParts = StreamPath.split('/');
    const streamKeyWithParams = pathParts[2];
    const streamKey = streamKeyWithParams ? streamKeyWithParams.split('?')[0] : 'unknown';
    
    console.log(`Live stream ended: ${streamKey}`);
    
    // Remove from active streams
    activeStreams.delete(streamKey);
    
    // Update stream status in database
    try {
      await updateStreamStatus(streamKey, false);
    } catch (dbError) {
      console.error(`Failed to update stream status in database: ${dbError.message}`);
    }
    
    // Stop direct FFmpeg transcoding
    stopDirectFFmpegTranscoding(streamKey);
    
    // Also stop the regular transcoding manager if it's enabled
    if (config.mediaServer.trans.adaptiveBitrate.enabled) {
      try {
        transcodingManager.stopTranscoding(streamKey);
        console.log(`Adaptive bitrate transcoding stopped for stream: ${streamKey}`);
      } catch (error) {
        console.error(`Error stopping transcoding manager: ${error.message}`);
      }
    }
  } catch (error) {
    console.error('Error in donePublish handler:', error);
  }
});

// Start direct FFmpeg transcoding
function startDirectFFmpegTranscoding(streamKey, StreamPath) {
  // Check if already transcoding
  if (transcodingProcesses.has(streamKey)) {
    console.log(`Already transcoding stream: ${streamKey}`);
    return;
  }
  
  console.log(`Starting direct FFmpeg transcoding for stream: ${streamKey}`);
  
  // Fix for undefined StreamPath
  const rtmpPath = StreamPath || `/live/${streamKey}`;
  
  // Create directory for stream if it doesn't exist
  const streamDir = path.join(liveDir, streamKey);
  if (!fs.existsSync(streamDir)) {
    fs.mkdirSync(streamDir, { recursive: true });
    console.log(`Created stream directory: ${streamDir}`);
  }
  
  // Create a simple empty playlist file as placeholder until FFmpeg generates one
  try {
    const playlistPath = path.join(streamDir, 'index.m3u8');
    if (!fs.existsSync(playlistPath)) {
      // Create a basic HLS playlist template
      const basicPlaylist = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n";
      fs.writeFileSync(playlistPath, basicPlaylist);
      console.log(`Created placeholder playlist at ${playlistPath}`);
    }
  } catch (error) {
    console.error('Error creating placeholder playlist:', error);
  }
  
  // Prepare FFmpeg command
  const inputUrl = `rtmp://${config.mediaServer.host}:${config.mediaServer.rtmp.port}${rtmpPath}`;
  const outputPath = path.join(liveDir, streamKey);
  
  console.log(`FFmpeg input: ${inputUrl}`);
  console.log(`FFmpeg output: ${outputPath}`);
  
  // Optimized FFmpeg command for stable live recording without disrupting live stream
  const ffmpegArgs = [
    // Input with buffer settings to prevent stalling
    '-i', inputUrl,
    '-fflags', '+genpts',       // Generate presentation timestamps
    '-avoid_negative_ts', 'make_zero',  // Handle timestamp issues
    '-max_delay', '5000000',    // 5 second max delay
    '-analyzeduration', '5000000',  // Analyze for 5 seconds
    '-probesize', '5000000',    // Probe size for stream analysis

    // Video encoding optimized for live recording
    '-c:v', 'libx264',
    '-preset', 'ultrafast',     // Fastest encoding to prevent lag
    '-tune', 'zerolatency',     // Optimize for low latency
    '-profile:v', 'main',       // Better quality than baseline
    '-level', '4.0',            // Higher level for better compatibility
    '-pix_fmt', 'yuv420p',      // Standard pixel format
    '-g', '60',                 // GOP size (2 seconds at 30fps)
    '-keyint_min', '60',        // Minimum keyframe interval
    '-sc_threshold', '0',       // Disable scene change detection
    '-b:v', '1500k',            // Fixed bitrate for consistency
    '-maxrate', '1800k',        // Maximum bitrate
    '-bufsize', '3000k',        // Buffer size

    // Audio encoding optimized for live recording
    '-c:a', 'aac',
    '-b:a', '128k',             // Fixed audio bitrate
    '-ar', '44100',             // Standard sample rate
    '-ac', '2',                 // Stereo audio
    '-async', '1',              // Audio sync method

    // HLS output optimized for live recording
    '-f', 'hls',
    '-hls_time', '2',           // 2-second segments for faster response
    '-hls_list_size', '6',      // Keep 6 segments (12 seconds buffer)
    '-hls_flags', 'delete_segments+append_list+independent_segments',
    '-hls_segment_type', 'mpegts',
    '-hls_allow_cache', '0',    // Disable caching for live content
    '-hls_segment_filename', path.join(outputPath, 'segment_%03d.ts'),
    '-method', 'PUT',           // Use PUT method for better reliability
    '-timeout', '10000000',     // 10 second timeout
    path.join(outputPath, 'index.m3u8')
  ];
  
  // Start FFmpeg process
  try {
    const ffmpegProcess = spawn(config.mediaServer.trans.ffmpeg, ffmpegArgs);
    
    // Register transcoding process
    transcodingProcesses.set(streamKey, ffmpegProcess);
    console.log(`Registered transcoding process for stream: ${streamKey}`);
    
    // Handle process events
    ffmpegProcess.stdout.on('data', (data) => {
      console.log(`FFmpeg stdout [${streamKey}]: ${data.toString().trim()}`);
    });
    
    ffmpegProcess.stderr.on('data', (data) => {
      // Enhanced logging for FFmpeg stderr with better filtering
      const msg = data.toString().trim();

      // Log important messages and progress
      if (msg.includes('Error') || msg.includes('error')) {
        console.error(`FFmpeg ERROR [${streamKey}]: ${msg}`);
      } else if (msg.includes('warning') || msg.includes('Warning')) {
        console.warn(`FFmpeg WARNING [${streamKey}]: ${msg}`);
      } else if (msg.includes('frame=') || msg.includes('time=')) {
        // Log progress every 30 seconds to monitor health
        const now = Date.now();
        if (!ffmpegProcess.lastProgressLog || (now - ffmpegProcess.lastProgressLog) > 30000) {
          console.log(`FFmpeg progress [${streamKey}]: ${msg}`);
          ffmpegProcess.lastProgressLog = now;
        }
      } else if (msg.includes('Opening') || msg.includes('Stream mapping')) {
        console.log(`FFmpeg info [${streamKey}]: ${msg}`);
      }
    });
    
    ffmpegProcess.on('close', (code) => {
      console.log(`FFmpeg process for ${streamKey} exited with code ${code}`);

      // Clean up watchdog interval
      if (ffmpegProcess.watchdogInterval) {
        clearInterval(ffmpegProcess.watchdogInterval);
      }

      // Remove from tracking
      transcodingProcesses.delete(streamKey);

      // Log exit reason
      if (code === 0) {
        console.log(`FFmpeg process for ${streamKey} completed successfully`);
      } else if (code === null) {
        console.log(`FFmpeg process for ${streamKey} was terminated`);
      } else {
        console.warn(`FFmpeg process for ${streamKey} exited with error code ${code}`);
      }
    });

    ffmpegProcess.on('error', (err) => {
      console.error(`FFmpeg process error for ${streamKey}:`, err);

      // Clean up watchdog interval
      if (ffmpegProcess.watchdogInterval) {
        clearInterval(ffmpegProcess.watchdogInterval);
      }

      // Remove from tracking
      transcodingProcesses.delete(streamKey);
    });
    
    // Enhanced watchdog system for monitoring recording health
    const watchdogInterval = setInterval(() => {
      // Check if process is still running
      if (!transcodingProcesses.has(streamKey)) {
        clearInterval(watchdogInterval);
        return;
      }

      // Check if segments are being created regularly
      fs.readdir(outputPath, (err, files) => {
        if (err) {
          console.error(`Error reading output directory ${outputPath}:`, err);
          return;
        }

        const segmentFiles = files.filter(file => file.endsWith('.ts'));
        const playlistExists = files.includes('index.m3u8');

        if (segmentFiles.length === 0 && !ffmpegProcess.segmentWarningShown) {
          console.warn(`No segment files found for stream ${streamKey}. Monitoring...`);
          ffmpegProcess.segmentWarningShown = true;
        } else if (segmentFiles.length > 0 && !playlistExists) {
          console.warn(`Segments exist but no playlist for stream ${streamKey}. This may be temporary.`);
        } else if (segmentFiles.length > 0 && playlistExists) {
          // Check if segments are fresh (created within last 10 seconds)
          const now = Date.now();
          let hasRecentSegment = false;

          segmentFiles.forEach(file => {
            const filePath = path.join(outputPath, file);
            try {
              const stats = fs.statSync(filePath);
              if ((now - stats.mtime.getTime()) < 10000) {
                hasRecentSegment = true;
              }
            } catch (statErr) {
              // File might have been deleted, ignore
            }
          });

          if (!hasRecentSegment && !ffmpegProcess.staleWarningShown) {
            console.warn(`No recent segments for stream ${streamKey}. Stream may have stalled.`);
            ffmpegProcess.staleWarningShown = true;

            // Reset warning after 30 seconds
            setTimeout(() => {
              if (ffmpegProcess.staleWarningShown) {
                ffmpegProcess.staleWarningShown = false;
              }
            }, 30000);
          }
        }
      });
    }, 5000); // Check every 5 seconds

    // Store watchdog reference for cleanup
    ffmpegProcess.watchdogInterval = watchdogInterval;

    // Initial segment creation check after 15 seconds
    setTimeout(() => {
      fs.readdir(outputPath, (err, files) => {
        if (err) {
          console.error(`Error reading output directory ${outputPath}:`, err);
          return;
        }

        const segmentFiles = files.filter(file => file.endsWith('.ts'));
        if (segmentFiles.length === 0) {
          console.error(`CRITICAL: No segment files created for stream ${streamKey} after 15 seconds!`);
          console.log(`Attempting recovery with fallback settings for ${streamKey}...`);

          // Kill the current process and its watchdog
          if (ffmpegProcess.watchdogInterval) {
            clearInterval(ffmpegProcess.watchdogInterval);
          }
          ffmpegProcess.kill('SIGTERM');
          transcodingProcesses.delete(streamKey);

          // Start recovery process with minimal settings
          setTimeout(() => {
            const recoveryArgs = [
              '-i', inputUrl,
              '-c:v', 'libx264',
              '-preset', 'superfast',  // Even faster than ultrafast
              '-tune', 'zerolatency',
              '-profile:v', 'baseline',
              '-level', '3.0',
              '-pix_fmt', 'yuv420p',
              '-b:v', '800k',          // Lower bitrate
              '-c:a', 'aac',
              '-b:a', '64k',           // Lower audio bitrate
              '-ar', '22050',          // Lower sample rate
              '-ac', '1',              // Mono audio
              '-f', 'hls',
              '-hls_time', '2',
              '-hls_list_size', '3',
              '-hls_flags', 'delete_segments',
              '-hls_segment_filename', path.join(outputPath, 'recovery_%d.ts'),
              path.join(outputPath, 'index.m3u8')
            ];
            
            try {
              const newProcess = spawn(config.mediaServer.trans.ffmpeg, simpleArgs);
              transcodingProcesses.set(streamKey, newProcess);
              console.log(`Restarted FFmpeg for stream: ${streamKey} with simpler settings`);
              
              newProcess.stderr.on('data', (data) => {
                const msg = data.toString().trim();
                if (msg.includes('Error') || msg.includes('error')) {
                  console.log(`FFmpeg restart stderr [${streamKey}]: ${msg}`);
                }
              });
              
              newProcess.on('close', (code) => {
                console.log(`Restarted FFmpeg process for ${streamKey} exited with code ${code}`);
                transcodingProcesses.delete(streamKey);
              });
            } catch (restartErr) {
              console.error(`Failed to restart FFmpeg for ${streamKey}:`, restartErr);
            }
          }, 1000);
          
        } else {
          console.log(`Stream ${streamKey} is generating segments successfully. ${segmentFiles.length} segments found.`);
        }
      });
    }, 10000); // Check after 10 seconds
    
    console.log(`HLS stream will be available at: http://${config.mediaServer.host}:${config.mediaServer.http.port}/live/${streamKey}/index.m3u8`);
    
  } catch (spawnError) {
    console.error(`Failed to start FFmpeg for stream ${streamKey}:`, spawnError);
  }
}

// Stop direct FFmpeg transcoding
function stopDirectFFmpegTranscoding(streamKey) {
  const ffmpegProcess = transcodingProcesses.get(streamKey);
  if (!ffmpegProcess) {
    console.log(`No active transcoding for stream: ${streamKey}`);
    return;
  }
  
  console.log(`Stopping FFmpeg transcoding for stream: ${streamKey}`);
  
  try {
    // Send SIGTERM signal to allow FFmpeg to finish gracefully
    ffmpegProcess.kill('SIGTERM');
    transcodingProcesses.delete(streamKey);
    console.log(`Transcoding process terminated for stream: ${streamKey}`);
  } catch (error) {
    console.error(`Error stopping transcoding for ${streamKey}:`, error);
  }
}

// Register signal handlers for graceful shutdown
process.on('SIGINT', () => {
  console.log('\nReceived SIGINT. Initiating graceful shutdown...');
  shutdownHandler.gracefulShutdown();
});

process.on('SIGTERM', () => {
  console.log('\nReceived SIGTERM. Initiating graceful shutdown...');
  shutdownHandler.gracefulShutdown();
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  if (err.code === 'ECONNREFUSED' && err.syscall === 'connect') {
    // Handle specific connection refused errors more gracefully
    console.warn(`Connection refused: ${err.message}`);
  } else {
    console.error('Uncaught exception:', err);
    // Only initiate shutdown for serious errors, not connection issues
    if (err.code !== 'ECONNREFUSED') {
      shutdownHandler.gracefulShutdown();
    }
  }
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason) => {
  // Known issue: Connection to metrics/health check service port 25888
  if (reason && reason.code === 'ECONNREFUSED' && reason.port === 25888) {
    console.warn(`Metrics/Health check service connection refused (port 25888). Continuing operation.`);
    return; // Don't initiate shutdown for known metrics service issue
  }
  
  // Handle other connection refused errors gracefully
  if (reason && reason.code === 'ECONNREFUSED') {
    console.warn(`Connection refused in promise: ${reason.message}`);
    return; // Don't initiate shutdown for connection issues
  }
  
  console.error('Unhandled rejection:', reason);
  
  // Only initiate shutdown for serious errors, not connection issues
  if (!reason || (reason.code !== 'ECONNREFUSED' && reason.code !== 'ETIMEDOUT')) {
    shutdownHandler.gracefulShutdown();
  }
});

// Log server information
console.log(`RTMP Server running on rtmp://${config.mediaServer.host}:${config.mediaServer.rtmp.port}/live`);
console.log(`HTTP Server running on http://${config.mediaServer.host}:${config.mediaServer.http.port}/live`);
console.log(`API Server running on http://${config.mediaServer.host}:${config.mediaServer.http.port}/api`);

if (config.mediaServer.trans.adaptiveBitrate.enabled) {
  console.log(`HLS Adaptive Bitrate Streams available at http://${config.mediaServer.host}:${config.mediaServer.http.port}/live/[STREAM_KEY]/index.m3u8`);
  
  // Log configured bitrate variants
  console.log('Configured bitrate variants:');
  config.mediaServer.trans.adaptiveBitrate.variantsConfig.forEach((variant) => {
    console.log(`- ${variant.name}: ${variant.width}x${variant.height} @ ${variant.bitrate} (video) / ${variant.audio} (audio)`);
  });
} else {
  console.log(`HLS Streams available at http://${config.mediaServer.host}:${config.mediaServer.http.port}/live/[STREAM_NAME]/index.m3u8`);
  console.log(`DASH Streams available at http://${config.mediaServer.host}:${config.mediaServer.http.port}/live/[STREAM_NAME]/index.mpd`);
}

// Log recorded video streams path (served by static file server on port 8589)
console.log(`Recorded video streams available at http://${config.mediaServer.host}:8589/recorded/[STREAM_KEY]/index.m3u8`);

// Log S3 upload information if enabled
if (config.aws.s3.uploadEnabled) {
  console.log(`S3 Upload enabled to bucket: ${config.aws.s3.bucket}/${config.aws.s3.prefix}`);
  
  if (config.aws.cloudfront.enabled) {
    console.log(`CloudFront invalidation enabled for distribution: ${config.aws.cloudfront.distributionId}`);
  }
}

// Log CloudWatch metrics information if enabled
if (config.aws.cloudwatch.enabled) {
  console.log(`CloudWatch metrics enabled in namespace: ${config.aws.cloudwatch.namespace}`);
  console.log(`Health check metrics will be published every ${config.health.healthCheckInterval} seconds`);
}

console.log('\nPublish authentication is ENABLED. Streams require a valid JWT token:');
console.log(`rtmp://${config.mediaServer.host}:${config.mediaServer.rtmp.port}/live/<streamKey>?token=<JWT>`);
console.log('Use the /api/v1/stream/token endpoint to generate valid tokens for streaming.');

// Log stateless mode status
if (config.server.stateless) {
  console.log('\n🔄 Running in STATELESS mode - temporary files will be removed after upload to S3');
} else {
  console.log('\n💾 Running in STATEFUL mode - temporary files will be kept on disk');
}

/**
 * Monitor segment file creation for a stream
 * @param {String} streamKey - Stream key to monitor
 */
function monitorSegmentCreation(streamKey) {
  console.log(`Starting segment file monitoring for stream: ${streamKey}`);
  
  // Create directory for this stream key if it doesn't exist
  const streamDir = path.join(liveDir, streamKey);
  if (!fs.existsSync(streamDir)) {
    fs.mkdirSync(streamDir, { recursive: true });
    console.log(`Created stream directory for monitoring: ${streamDir}`);
  }
  
  // Create a basic master playlist file if it doesn't exist
  const masterPlaylistPath = path.join(streamDir, 'index.m3u8');
  if (!fs.existsSync(masterPlaylistPath)) {
    try {
      // Create a basic HLS playlist
      const basicPlaylist = 
        "#EXTM3U\n" +
        "#EXT-X-VERSION:3\n" +
        "#EXT-X-TARGETDURATION:2\n" +
        "#EXT-X-MEDIA-SEQUENCE:0\n";
      
      fs.writeFileSync(masterPlaylistPath, basicPlaylist);
      console.log(`Created initial master playlist at ${masterPlaylistPath}`);
    } catch (error) {
      console.error(`Error creating master playlist: ${error.message}`);
    }
  }
  
  // Check after 15 seconds if any segment files have been created (increased from 10 seconds)
  setTimeout(() => {
    try {
      // Define a recursive function to check for .ts segment files in a directory and its subdirectories
      const checkSegments = (dir) => {
        let segmentFound = false;
        
        try {
          const entries = fs.readdirSync(dir);
          
          for (const entry of entries) {
            const fullPath = path.join(dir, entry);
            
            try {
              const stats = fs.statSync(fullPath);
              
              if (stats.isDirectory()) {
                // Recursively check subdirectories
                if (checkSegments(fullPath)) {
                  segmentFound = true;
                }
              } else if (entry.endsWith('.ts') || entry.endsWith('.m3u8')) {
                // Found a segment file or playlist
                console.log(`Found segment file: ${fullPath}`);
                segmentFound = true;
              }
            } catch (statError) {
              console.error(`Error checking file stats for ${fullPath}: ${statError.message}`);
            }
          }
        } catch (readError) {
          console.error(`Error reading directory ${dir}: ${readError.message}`);
        }
        
        return segmentFound;
      };
      
      // Check for segment files
      const segmentFound = checkSegments(streamDir);
      
      if (!segmentFound) {
        console.error(`No segment files created for stream ${streamKey} after 15 seconds`);
        console.log(`This may indicate an issue with the stream source or FFmpeg transcoding`);
        
        // Check if FFmpeg process is running for this stream
        if (transcodingProcesses.has(streamKey)) {
          const ffmpegProcess = transcodingProcesses.get(streamKey);
          console.log(`FFmpeg process exists for stream ${streamKey}, checking status...`);
          
          if (ffmpegProcess && ffmpegProcess.pid) {
            console.log(`FFmpeg process is running with PID: ${ffmpegProcess.pid}`);
          } else {
            console.error(`FFmpeg process for stream ${streamKey} is not running properly`);
            
            // Try to restart transcoding
            try {
              console.log(`Attempting to restart transcoding for stream ${streamKey}`);
              stopDirectFFmpegTranscoding(streamKey);
              startDirectFFmpegTranscoding(streamKey, `/live/${streamKey}`);
            } catch (restartError) {
              console.error(`Failed to restart transcoding: ${restartError.message}`);
            }
          }
        } else {
          console.error(`No FFmpeg process found for stream ${streamKey}`);
          
          // Try to start transcoding if not already running
          try {
            console.log(`Attempting to start transcoding for stream ${streamKey}`);
            startDirectFFmpegTranscoding(streamKey, `/live/${streamKey}`);
          } catch (startError) {
            console.error(`Failed to start transcoding: ${startError.message}`);
          }
        }
      } else {
        console.log(`Segment files confirmed for stream ${streamKey} - playback should be working`);
      }
    } catch (error) {
      console.error(`Error in segment file monitoring: ${error.message}`);
      console.error(error.stack);
    }
  }, 15000); // Increased to 15 seconds
}

} // End of initializeMediaServer function

/**
 * Graceful Shutdown Handler
 * Handles process termination signals to ensure clean shutdown
 */

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const config = require('../config');

// Track running components
const components = {
  nms: null,
  uploader: null,
  transcodingManager: null,
  healthCheck: null,
  mongoConnection: null,
  server: null,
  mediaServerProcess: null,
  rankingScheduler: null,
  streamReminderScheduler: null
};

// Track shutdown state
const shutdownState = {
  shuttingDown: false,
  startTime: null,
  ffmpegProcessesAtStart: 0,
  uploadQueueAtStart: 0,
  activeStreamsAtStart: 0,
  maxWaitTimeMs: 30000, // 30 seconds max wait
  forceShutdownTimeout: null
};

/**
 * Register Node Media Server instance
 * @param {Object} nms - Node Media Server instance
 */
function registerNMS(nms) {
  components.nms = nms;
  console.log('Shutdown handler: NMS registered');
}

/**
 * Register media server child process
 * @param {Object} process - Child process instance
 */
function registerMediaServerProcess(process) {
  components.mediaServerProcess = process;
  console.log('Shutdown handler: Media server process registered');
}

/**
 * Register ranking scheduler
 * @param {Object} scheduler - Ranking scheduler instance
 */
function registerRankingScheduler(scheduler) {
  components.rankingScheduler = scheduler;
  console.log('Shutdown handler: Ranking scheduler registered');
}

/**
 * Register stream reminder scheduler
 * @param {Object} scheduler - Stream reminder scheduler instance
 */
function registerStreamReminderScheduler(scheduler) {
  components.streamReminderScheduler = scheduler;
  console.log('Shutdown handler: Stream reminder scheduler registered');
}

/**
 * Register uploader instance
 * @param {Object} uploader - Uploader instance
 */
function registerUploader(uploader) {
  components.uploader = uploader;
  console.log('Shutdown handler: Uploader registered');
}

/**
 * Register transcoding manager
 * @param {Object} transcodingManager - Transcoding manager instance
 */
function registerTranscodingManager(transcodingManager) {
  components.transcodingManager = transcodingManager;
  console.log('Shutdown handler: Transcoding manager registered');
}

/**
 * Register health check
 * @param {Object} healthCheck - Health check instance
 */
function registerHealthCheck(healthCheck) {
  components.healthCheck = healthCheck;
  console.log('Shutdown handler: Health check registered');
}

/**
 * Register MongoDB connection
 * @param {Object} connection - Mongoose connection
 */
function registerMongoConnection(connection) {
  components.mongoConnection = connection;
  console.log('Shutdown handler: MongoDB connection registered');
}

/**
 * Register Express server
 * @param {Object} server - HTTP server instance
 */
function registerServer(server) {
  components.server = server;
  console.log('Shutdown handler: Server registered');
}

/**
 * Find all running FFmpeg processes
 * @returns {Promise<Array>} - Array of PIDs
 */
async function findFFmpegProcesses() {
  return new Promise((resolve, reject) => {
    if (process.platform === 'win32') {
      exec('tasklist /FI "IMAGENAME eq ffmpeg.exe" /FO CSV', (error, stdout) => {
        if (error) {
          console.error('Error finding FFmpeg processes:', error);
          return resolve([]);
        }
        
        // Parse the CSV output
        const lines = stdout.trim().split('\n').slice(1); // Skip header
        const pids = lines.map(line => {
          const match = line.match(/"ffmpeg.exe",(\d+),/);
          return match ? parseInt(match[1]) : null;
        }).filter(Boolean);
        
        resolve(pids);
      });
    } else {
      // Unix-like systems
      exec('pgrep ffmpeg', (error, stdout) => {
        if (error && error.code !== 1) {
          console.error('Error finding FFmpeg processes:', error);
          return resolve([]);
        }
        
        const pids = stdout.trim().split('\n')
          .filter(Boolean)
          .map(pid => parseInt(pid));
        
        resolve(pids);
      });
    }
  });
}

/**
 * Kill an FFmpeg process gracefully
 * @param {Number} pid - Process ID
 */
async function killFFmpegProcess(pid) {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      exec(`taskkill /PID ${pid} /T`, (error) => {
        if (error) {
          console.error(`Error killing FFmpeg process ${pid}:`, error);
        } else {
          console.log(`FFmpeg process ${pid} terminated`);
        }
        resolve();
      });
    } else {
      // Send SIGTERM first to allow graceful shutdown
      exec(`kill -15 ${pid}`, (error) => {
        if (error) {
          console.error(`Error sending SIGTERM to FFmpeg process ${pid}:`, error);
          // Try SIGKILL as a last resort
          exec(`kill -9 ${pid}`, () => {
            console.log(`FFmpeg process ${pid} killed with SIGKILL`);
            resolve();
          });
        } else {
          console.log(`FFmpeg process ${pid} terminated with SIGTERM`);
          resolve();
        }
      });
    }
  });
}

/**
 * Clean up temporary files
 */
async function cleanupTempFiles() {
  const mediaRoot = config.mediaServer.http.mediaroot;
  
  if (!fs.existsSync(mediaRoot)) {
    return;
  }
  
  try {
    // Only clean up temp files after they've been uploaded
    if (components.uploader && components.uploader.getStats().pendingUploads === 0) {
      console.log('Cleanup: Removing temporary files from media directory...');
      
      // We only remove files if they've been uploaded to S3
      if (config.aws.s3.uploadEnabled) {
        const hlsDir = path.join(mediaRoot, 'hls');
        const liveDir = path.join(mediaRoot, 'live');
        const uploadsDir = path.join(mediaRoot, 'uploads');

        if (fs.existsSync(hlsDir)) {
          fs.rmSync(hlsDir, { recursive: true, force: true });
          console.log(`Removed directory: ${hlsDir}`);
        }

        if (fs.existsSync(liveDir)) {
          fs.rmSync(liveDir, { recursive: true, force: true });
          console.log(`Removed directory: ${liveDir}`);
        }

        // Clean up old upload files (keep recent ones)
        if (fs.existsSync(uploadsDir)) {
          const { cleanupUploads } = require('./upload-cleanup');
          cleanupUploads(1); // Clean files older than 1 hour during shutdown
        }
      }
    }
  } catch (error) {
    console.error('Error cleaning up temporary files:', error);
  }
}

/**
 * Check if shutdown conditions are met
 * @returns {Boolean} - Whether shutdown can proceed
 */
function canCompleteShutdown() {
  // Check if uploader queue is drained
  const uploaderReady = !components.uploader || 
                        !components.uploader.isWatching || 
                        components.uploader.getStats().pendingUploads === 0;
  
  // Check if all transcoding has stopped
  const transcodingReady = !components.transcodingManager || 
                          Object.keys(components.transcodingManager.getActiveTranscodings()).length === 0;
  
  // Check if all streams have ended
  const streamsEnded = !components.nms || 
                      !components.nms.getServer || 
                      Object.keys(components.nms.getServer() || {}).length === 0;
  
  // Check if we've waited too long
  const timedOut = shutdownState.startTime && 
                  (Date.now() - shutdownState.startTime) > shutdownState.maxWaitTimeMs;
  
  if (timedOut) {
    console.log('Shutdown: Max wait time exceeded, forcing shutdown');
    return true;
  }
  
  return uploaderReady && transcodingReady && streamsEnded;
}

/**
 * Perform graceful shutdown
 */
async function gracefulShutdown() {
  if (shutdownState.shuttingDown) {
    console.log('Shutdown already in progress...');
    return;
  }
  
  shutdownState.shuttingDown = true;
  shutdownState.startTime = Date.now();
  
  console.log('\n🛑 SHUTDOWN INITIATED - Starting graceful shutdown sequence');
  
  // Prevent new shutdown signals during shutdown
  process.removeAllListeners('SIGINT');
  process.removeAllListeners('SIGTERM');
  process.on('SIGINT', () => {
    console.log('Additional shutdown signal received, still shutting down...');
  });
  process.on('SIGTERM', () => {
    console.log('Additional shutdown signal received, still shutting down...');
  });
  
  // Set a timeout for force shutdown
  shutdownState.forceShutdownTimeout = setTimeout(() => {
    console.error(`\n⚠ Graceful shutdown timed out after ${shutdownState.maxWaitTimeMs / 1000} seconds. Forcing exit... `);
    process.exit(1);
  }, shutdownState.maxWaitTimeMs);
  
  try {
    // Stop health check first to prevent false alarms
    if (components.healthCheck) {
      console.log('Stopping health check...');
      components.healthCheck.stopPeriodicHealthCheck();
    }
    
    // Find all FFmpeg processes at start
    const ffmpegPids = await findFFmpegProcesses();
    shutdownState.ffmpegProcessesAtStart = ffmpegPids.length;
    console.log(`Found ${ffmpegPids.length} FFmpeg processes running`);
    
    // Stop transcoding manager
    if (components.transcodingManager) {
      console.log('Stopping transcoding manager...');
      components.transcodingManager.stopAllTranscodings();
    }
    
    // Stop Node Media Server
    if (components.nms) {
      console.log('Stopping Node Media Server...');
      components.nms.stop();
    }
    
    // Stop ranking scheduler
    if (components.rankingScheduler) {
      console.log('Stopping ranking scheduler...');
      try {
        components.rankingScheduler.stop();
      } catch (error) {
        console.error('Error stopping ranking scheduler:', error);
      }
    }

    // Stop stream reminder scheduler
    if (components.streamReminderScheduler) {
      console.log('Stopping stream reminder scheduler...');
      try {
        components.streamReminderScheduler.stop();
      } catch (error) {
        console.error('Error stopping stream reminder scheduler:', error);
      }
    }

    // Kill any media server child process
    if (components.mediaServerProcess) {
      console.log('Terminating media server child process...');
      try {
        components.mediaServerProcess.kill();
      } catch (error) {
        console.error('Error terminating media server process:', error);
      }
    }
    
    // Kill any remaining FFmpeg processes
    if (ffmpegPids.length > 0) {
      console.log('Terminating FFmpeg processes...');
      await Promise.all(ffmpegPids.map(killFFmpegProcess));
    }
    
    // Wait for uploader to finish
    if (components.uploader && components.uploader.isWatching) {
      shutdownState.uploadQueueAtStart = components.uploader.getStats().pendingUploads;
      console.log(`Waiting for ${shutdownState.uploadQueueAtStart} pending uploads to complete...`);
      components.uploader.stopWatching();
      
      await waitForUploadsToComplete();
    }
    
    // Clean up temporary files
    await cleanupTempFiles();
    
    // Close MongoDB connection
    if (components.mongoConnection) {
      console.log('Closing MongoDB connection...');
      await components.mongoConnection.close();
    }
    
    // Close HTTP server
    if (components.server) {
      console.log('Closing HTTP server...');
      components.server.close(() => {
        console.log('HTTP server closed');
      });
    }
    
    // Clear the force shutdown timeout
    clearTimeout(shutdownState.forceShutdownTimeout);
    
    console.log('\n✅ Graceful shutdown completed successfully');
    process.exit(0);
  } catch (error) {
    console.error('Error during shutdown:', error);
    process.exit(1);
  }
}

/**
 * Wait for uploads to complete
 */
async function waitForUploadsToComplete() {
  return new Promise((resolve) => {
    const checkInterval = setInterval(() => {
      if (canCompleteShutdown()) {
        clearInterval(checkInterval);
        
        if (components.uploader && components.uploader.getStats().pendingUploads > 0) {
          console.log('⚠ Some uploads are still pending, but max wait time reached');
        } else {
          console.log('✅ Upload queue drained successfully');
        }
        
        resolve();
      } else {
        const stats = components.uploader ? components.uploader.getStats() : { pendingUploads: 0 };
        console.log(`Waiting for ${stats.pendingUploads} pending uploads to complete...`);
      }
    }, 1000);
  });
}

// Register shutdown handlers
process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);
process.on('SIGHUP', gracefulShutdown);

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  gracefulShutdown();
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
  gracefulShutdown();
});

module.exports = {
  registerNMS,
  registerUploader,
  registerTranscodingManager,
  registerHealthCheck,
  registerMongoConnection,
  registerServer,
  registerMediaServerProcess,
  registerRankingScheduler,
  registerStreamReminderScheduler,
  gracefulShutdown,
  findFFmpegProcesses,
  cleanupTempFiles
};
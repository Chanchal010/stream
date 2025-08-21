/**
 * Graceful Shutdown Utility
 * Handles clean shutdown of all system components
 */

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const config = require('../config');

// Track components that need to be shutdown
let components = {
  mediaServer: null,
  uploader: null,
  transcodingProcesses: new Map(),
  cleanupTasks: []
};

// Track shutdown state
let isShuttingDown = false;
let shutdownTimeout = null;
const MAX_SHUTDOWN_TIME = 30000; // 30 seconds max for shutdown

/**
 * Register the media server for graceful shutdown
 * 
 * @param {Object} nms - Node Media Server instance
 */
function registerMediaServer(nms) {
  components.mediaServer = nms;
  console.log('Media server registered for graceful shutdown');
}

/**
 * Register the uploader for graceful shutdown
 * 
 * @param {Object} uploader - HLS Uploader instance
 */
function registerUploader(uploader) {
  components.uploader = uploader;
  console.log('Uploader registered for graceful shutdown');
}

/**
 * Register a transcoding process
 * 
 * @param {String} streamKey - Stream key
 * @param {Object} process - FFmpeg process
 */
function registerTranscodingProcess(streamKey, process) {
  components.transcodingProcesses.set(streamKey, process);
  console.log(`Registered transcoding process for stream: ${streamKey}`);
}

/**
 * Unregister a transcoding process
 * 
 * @param {String} streamKey - Stream key
 */
function unregisterTranscodingProcess(streamKey) {
  if (components.transcodingProcesses.has(streamKey)) {
    components.transcodingProcesses.delete(streamKey);
    console.log(`Unregistered transcoding process for stream: ${streamKey}`);
  }
}

/**
 * Register a cleanup task to run during shutdown
 * 
 * @param {Function} task - Cleanup function that returns a promise
 * @param {String} name - Name of the task for logging
 */
function registerCleanupTask(task, name) {
  components.cleanupTasks.push({ task, name });
  console.log(`Registered cleanup task: ${name}`);
}

/**
 * Stop the media server
 * 
 * @returns {Promise<void>}
 */
async function stopMediaServer() {
  if (!components.mediaServer) {
    console.log('No media server registered, skipping');
    return;
  }
  
  console.log('Stopping media server...');
  
  return new Promise((resolve) => {
    try {
      // Stop accepting new connections
      components.mediaServer.stop();
      console.log('Media server stopped');
      resolve();
    } catch (error) {
      console.error('Error stopping media server:', error);
      resolve(); // Continue shutdown even if there's an error
    }
  });
}

/**
 * Stop all transcoding processes
 * 
 * @returns {Promise<void>}
 */
async function stopTranscodingProcesses() {
  if (components.transcodingProcesses.size === 0) {
    console.log('No transcoding processes to stop, skipping');
    return;
  }
  
  console.log(`Stopping ${components.transcodingProcesses.size} transcoding processes...`);
  
  const promises = [];
  
  for (const [streamKey, process] of components.transcodingProcesses.entries()) {
    promises.push(new Promise((resolve) => {
      try {
        // Send SIGTERM to allow FFmpeg to finish the current segment
        process.kill('SIGTERM');
        console.log(`Sent SIGTERM to transcoding process for stream: ${streamKey}`);
        
        // Set a timeout to force kill if it doesn't exit
        const timeout = setTimeout(() => {
          try {
            process.kill('SIGKILL');
            console.log(`Force killed transcoding process for stream: ${streamKey}`);
          } catch (e) {
            // Process might have already exited
          }
          resolve();
        }, 5000);
        
        // Listen for process exit
        process.on('exit', () => {
          clearTimeout(timeout);
          console.log(`Transcoding process for stream ${streamKey} exited`);
          resolve();
        });
      } catch (error) {
        console.error(`Error stopping transcoding process for stream ${streamKey}:`, error);
        resolve(); // Continue shutdown even if there's an error
      }
    }));
  }
  
  await Promise.all(promises);
  console.log('All transcoding processes stopped');
}

/**
 * Drain the uploader queue
 * 
 * @returns {Promise<void>}
 */
async function drainUploaderQueue() {
  if (!components.uploader) {
    console.log('No uploader registered, skipping');
    return;
  }
  
  console.log('Stopping uploader watcher...');
  components.uploader.stop();
  
  const stats = components.uploader.getStats();
  if (stats.pendingUploads === 0) {
    console.log('No pending uploads, uploader queue drained');
    return;
  }
  
  console.log(`Draining uploader queue (${stats.pendingUploads} pending uploads)...`);
  
  return new Promise((resolve) => {
    const checkInterval = setInterval(() => {
      const currentStats = components.uploader.getStats();
      console.log(`Remaining uploads: ${currentStats.pendingUploads}`);
      
      if (currentStats.pendingUploads === 0) {
        clearInterval(checkInterval);
        console.log('Uploader queue drained');
        resolve();
      }
    }, 1000);
    
    // Set a timeout to resolve anyway after a certain time
    setTimeout(() => {
      clearInterval(checkInterval);
      console.log('Uploader drain timeout reached, continuing shutdown');
      resolve();
    }, 15000); // 15 seconds max wait for uploads
  });
}

/**
 * Run registered cleanup tasks
 * 
 * @returns {Promise<void>}
 */
async function runCleanupTasks() {
  if (components.cleanupTasks.length === 0) {
    console.log('No cleanup tasks registered, skipping');
    return;
  }
  
  console.log(`Running ${components.cleanupTasks.length} cleanup tasks...`);
  
  for (const { task, name } of components.cleanupTasks) {
    try {
      console.log(`Running cleanup task: ${name}`);
      await task();
      console.log(`Cleanup task completed: ${name}`);
    } catch (error) {
      console.error(`Error in cleanup task ${name}:`, error);
      // Continue with other tasks even if one fails
    }
  }
  
  console.log('All cleanup tasks completed');
}

/**
 * Clean up temporary files
 * 
 * @returns {Promise<void>}
 */
async function cleanupTemporaryFiles() {
  // Only clean up if we're using local storage
  if (config.aws.s3.uploadEnabled) {
    const mediaRoot = config.mediaServer.http.mediaroot;
    console.log(`Cleaning up temporary files in ${mediaRoot}...`);
    
    // We don't want to delete the media root itself, just its contents
    if (fs.existsSync(mediaRoot)) {
      try {
        // Read all directories in the media root
        const dirs = fs.readdirSync(mediaRoot, { withFileTypes: true })
          .filter(dirent => dirent.isDirectory())
          .map(dirent => path.join(mediaRoot, dirent.name));
        
        // Clean up each directory
        for (const dir of dirs) {
          // Skip node_modules or other non-media directories
          if (path.basename(dir) === 'node_modules' || path.basename(dir) === '.git') {
            continue;
          }
          
          console.log(`Cleaning up directory: ${dir}`);
          await new Promise((resolve, reject) => {
            // Use rm -rf for efficient directory cleanup
            exec(`rm -rf "${dir}"/*`, (error) => {
              if (error) {
                console.error(`Error cleaning up directory ${dir}:`, error);
                // Continue anyway
              }
              resolve();
            });
          });
        }
        
        console.log('Temporary files cleaned up');
      } catch (error) {
        console.error('Error cleaning up temporary files:', error);
      }
    }
  } else {
    console.log('S3 upload not enabled, skipping temporary file cleanup');
  }
}

/**
 * Check for orphaned FFmpeg processes and kill them
 * 
 * @returns {Promise<void>}
 */
async function killOrphanedProcesses() {
  console.log('Checking for orphaned FFmpeg processes...');
  
  return new Promise((resolve) => {
    // Find all FFmpeg processes
    exec('ps aux | grep ffmpeg | grep -v grep', (error, stdout) => {
      if (error) {
        // No processes found or command failed
        console.log('No orphaned FFmpeg processes found');
        return resolve();
      }
      
      const lines = stdout.trim().split('\n');
      if (lines.length === 0 || (lines.length === 1 && lines[0] === '')) {
        console.log('No orphaned FFmpeg processes found');
        return resolve();
      }
      
      console.log(`Found ${lines.length} potentially orphaned FFmpeg processes`);
      
      // Kill each process
      const killPromises = lines.map(line => {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 2) return Promise.resolve();
        
        const pid = parts[1];
        console.log(`Killing orphaned FFmpeg process with PID: ${pid}`);
        
        return new Promise((killResolve) => {
          exec(`kill -9 ${pid}`, (killError) => {
            if (killError) {
              console.error(`Error killing process ${pid}:`, killError);
            } else {
              console.log(`Killed orphaned FFmpeg process with PID: ${pid}`);
            }
            killResolve();
          });
        });
      });
      
      Promise.all(killPromises).then(resolve);
    });
  });
}

/**
 * Start the graceful shutdown process
 * 
 * @returns {Promise<void>}
 */
async function shutdown() {
  if (isShuttingDown) {
    console.log('Shutdown already in progress, ignoring duplicate signal');
    return;
  }
  
  isShuttingDown = true;
  console.log('\n🔄 LIFECYCLE EVENT: Starting graceful shutdown...');
  
  // Set a timeout for the entire shutdown process
  shutdownTimeout = setTimeout(() => {
    console.error('⚠️ Shutdown timeout reached, forcing exit');
    process.exit(1);
  }, MAX_SHUTDOWN_TIME);
  
  try {
    // Stop accepting new connections
    await stopMediaServer();
    
    // Stop transcoding processes
    await stopTranscodingProcesses();
    
    // Drain the uploader queue
    await drainUploaderQueue();
    
    // Run any registered cleanup tasks
    await runCleanupTasks();
    
    // Clean up temporary files
    await cleanupTemporaryFiles();
    
    // Kill any orphaned processes
    await killOrphanedProcesses();
    
    // Clear the timeout since we completed successfully
    clearTimeout(shutdownTimeout);
    
    console.log('\n✅ LIFECYCLE EVENT: Graceful shutdown completed');
    console.log('✅ LIFECYCLE EVENT: Queue drained, exiting with code 0');
    
    // Exit with success code
    process.exit(0);
  } catch (error) {
    console.error('❌ Error during shutdown:', error);
    
    // Clear the timeout and exit with error code
    clearTimeout(shutdownTimeout);
    process.exit(1);
  }
}

// Register signal handlers
function registerSignalHandlers() {
  // SIGTERM is sent by container orchestrators like Kubernetes or ECS
  process.on('SIGTERM', () => {
    console.log('\n📣 Received SIGTERM signal');
    shutdown();
  });
  
  // SIGINT is sent when pressing Ctrl+C
  process.on('SIGINT', () => {
    console.log('\n📣 Received SIGINT signal (Ctrl+C)');
    shutdown();
  });
  
  // Handle uncaught exceptions
  process.on('uncaughtException', (error) => {
    console.error('\n❌ Uncaught exception:', error);
    shutdown();
  });
  
  // Handle unhandled promise rejections
  process.on('unhandledRejection', (reason, promise) => {
    console.error('\n❌ Unhandled promise rejection:', reason);
    shutdown();
  });
  
  console.log('Signal handlers registered for graceful shutdown');
}

module.exports = {
  registerMediaServer,
  registerUploader,
  registerTranscodingProcess,
  unregisterTranscodingProcess,
  registerCleanupTask,
  shutdown,
  registerSignalHandlers
}; 
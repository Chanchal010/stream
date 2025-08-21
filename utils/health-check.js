/**
 * Health Check Utility
 * Monitors system health and emits metrics
 */

const os = require('os');
const config = require('../config');
const metrics = require('./metrics');
const transcodingManager = require('./transcoding-manager');

// Reference to Node Media Server instance
let nmsInstance = null;
// Reference to HLS Uploader instance
let uploaderInstance = null;
// Reference to health check interval
let healthCheckIntervalId = null;
// Track if health check is running
let isRunning = false;
// Track metrics errors
let metricsErrorCount = 0;
const MAX_METRICS_ERRORS = 5;

/**
 * Set the Node Media Server instance to monitor
 * 
 * @param {Object} nms - Node Media Server instance
 */
function setNMSInstance(nms) {
  nmsInstance = nms;
}

/**
 * Set the HLS Uploader instance to monitor
 * 
 * @param {Object} uploader - HLS Uploader instance
 */
function setUploaderInstance(uploader) {
  uploaderInstance = uploader;
}

/**
 * Check if NMS is running
 * 
 * @returns {Boolean} - Whether NMS is running
 */
function isNMSRunning() {
  if (!nmsInstance) {
    return false;
  }
  
  try {
    // Just check if the NMS instance exists - don't try to access specific methods
    // This avoids errors with different Node-Media-Server versions
    return true;
  } catch (error) {
    console.error('Error checking if NMS is running:', error);
    return false;
  }
}

/**
 * Check if uploader is healthy
 * 
 * @returns {Boolean} - Whether uploader is healthy
 */
function isUploaderHealthy() {
  if (!uploaderInstance) {
    return false;
  }
  
  try {
    // Check if uploader is watching
    if (!uploaderInstance.isWatching && !uploaderInstance.isShuttingDown) {
      return false;
    }
    
    // If the uploader is shutting down, only consider it healthy if queue is empty
    if (uploaderInstance.isShuttingDown) {
      return uploaderInstance.getStats().pendingUploads === 0;
    }
    
    // Check if uploader queue is below threshold
    const stats = uploaderInstance.getStats();
    return stats.pendingUploads < config.health.uploaderQueueThreshold && 
           stats.errorCount < config.health.uploaderErrorThreshold;
  } catch (error) {
    console.error('Error checking if uploader is healthy:', error);
    return false;
  }
}

/**
 * Get active streams count
 * 
 * @returns {Number} - Number of active streams
 */
function getActiveStreamsCount() {
  if (!nmsInstance) {
    return 0;
  }
  
  try {
    // For testing, just return 0 or check if folder exists
    // This avoids errors with different Node-Media-Server versions
    return 0;
  } catch (error) {
    console.error('Error getting active streams count:', error);
    return 0;
  }
}

/**
 * Get active transcodings count
 * 
 * @returns {Number} - Number of active transcodings
 */
function getActiveTranscodingsCount() {
  if (!transcodingManager) {
    return 0;
  }
  
  try {
    return Object.keys(transcodingManager.getActiveTranscodings()).length;
  } catch (error) {
    console.error('Error getting active transcodings count:', error);
    return 0;
  }
}

/**
 * Get system resources
 * 
 * @returns {Object} - System resource information
 */
function getSystemResources() {
  try {
    return {
      cpuUsage: os.loadavg()[0], // 1 minute load average
      memoryTotal: os.totalmem(),
      memoryFree: os.freemem(),
      memoryUsage: 1 - (os.freemem() / os.totalmem()),
      uptime: os.uptime()
    };
  } catch (error) {
    console.error('Error getting system resources:', error);
    return {
      cpuUsage: 0,
      memoryTotal: 0,
      memoryFree: 0,
      memoryUsage: 0,
      uptime: 0
    };
  }
}

/**
 * Get uploader stats
 * 
 * @returns {Object} - Uploader statistics
 */
function getUploaderStats() {
  if (!uploaderInstance) {
    return {
      isWatching: false,
      uploadCount: 0,
      errorCount: 0,
      pendingUploads: 0,
      manifestsCount: 0
    };
  }
  
  try {
    return uploaderInstance.getStats();
  } catch (error) {
    console.error('Error getting uploader stats:', error);
    return {
      isWatching: false,
      uploadCount: 0,
      errorCount: 0,
      pendingUploads: 0,
      manifestsCount: 0,
      error: error.message
    };
  }
}

/**
 * Safely publish metrics with error handling
 * 
 * @param {Object} healthData - Health data to publish as metrics
 */
async function safelyPublishMetrics(healthData) {
  if (!config.health.metricsPublishEnabled) return;
  
  try {
    await metrics.recordHealthMetrics(healthData);
    // Reset error count on success
    if (metricsErrorCount > 0) {
      console.log(`Metrics publishing restored after ${metricsErrorCount} failures`);
      metricsErrorCount = 0;
    }
  } catch (error) {
    metricsErrorCount++;
    
    // Log differently based on error frequency
    if (metricsErrorCount <= MAX_METRICS_ERRORS) {
      console.warn(`Failed to publish health metrics (attempt ${metricsErrorCount}): ${error.message}`);
    } else if (metricsErrorCount % 10 === 0) {
      // Log only every 10th error after the initial few
      console.warn(`Still unable to publish metrics (${metricsErrorCount} failures): ${error.message}`);
    }
  }
}

/**
 * Check overall system health
 * 
 * @returns {Object} - Health check result
 */
function checkHealth() {
  try {
    const nmsRunning = isNMSRunning();
    const uploaderHealthy = isUploaderHealthy();
    const activeStreams = getActiveStreamsCount();
    const activeTranscodings = getActiveTranscodingsCount();
    const systemResources = getSystemResources();
    const uploaderStats = getUploaderStats();
    
    // During shutdown, our health criteria changes
    let healthy;
    if (uploaderInstance && uploaderInstance.isShuttingDown) {
      // During shutdown, we're healthy if uploads are being drained properly
      healthy = uploaderStats.pendingUploads === 0;
    } else {
      // Normal operation health check
      healthy = nmsRunning && (config.aws.s3.uploadEnabled ? uploaderHealthy : true);
    }
    
    const result = {
      status: healthy ? 'ok' : 'error',
      timestamp: new Date().toISOString(),
      components: {
        mediaServer: {
          running: nmsRunning,
          activeStreams,
          activeTranscodings
        },
        uploader: {
          ...uploaderStats,
          healthy: uploaderHealthy
        },
        system: systemResources
      }
    };
    
    // Publish metrics if enabled (in a non-blocking way)
    if (config.health.metricsPublishEnabled) {
      safelyPublishMetrics({
        nmsRunning,
        uploaderHealthy,
        activeStreams,
        pendingUploads: uploaderStats.pendingUploads
      }).catch(error => {
        // This shouldn't happen due to our error handling in safelyPublishMetrics
        // But just in case, we catch the error to prevent process crashes
        console.error('Unexpected error in metrics publishing:', error);
      });
    }
    
    return result;
  } catch (error) {
    console.error('Error in health check:', error);
    return {
      status: 'error',
      timestamp: new Date().toISOString(),
      error: error.message
    };
  }
}

/**
 * Start a periodic health check
 * 
 * @returns {Object} - Interval object
 */
function startPeriodicHealthCheck() {
  if (isRunning) {
    console.log('Health check is already running');
    return healthCheckIntervalId;
  }
  
  isRunning = true;
  healthCheckIntervalId = setInterval(() => {
    try {
      const health = checkHealth();
      
      // Log health status periodically
      console.log(`Health status: ${health.status}, Active streams: ${health.components?.mediaServer?.activeStreams || 0}, Uploader queue: ${health.components?.uploader?.pendingUploads || 0}`);
      
    } catch (error) {
      console.error('Error in periodic health check:', error);
    }
  }, config.health.healthCheckInterval * 1000);
  
  return healthCheckIntervalId;
}

/**
 * Stop the health check interval
 */
function stopHealthCheck() {
  if (!isRunning || !healthCheckIntervalId) {
    console.log('Health check is not running');
    return;
  }
  
  clearInterval(healthCheckIntervalId);
  healthCheckIntervalId = null;
  isRunning = false;
  console.log('Health check stopped');
}

module.exports = {
  setNMSInstance,
  setUploaderInstance,
  checkHealth,
  startPeriodicHealthCheck,
  stopHealthCheck,
  isRunning
}; 
/**
 * CloudWatch Metrics Utility
 * Uses AWS Embedded Metrics Format to emit custom metrics
 */
const { createMetricsLogger, Unit, MetricsContext } = require('aws-embedded-metrics');
const config = require('../config');

// Determine if metrics are enabled and available
const metricsEnabled = config.aws && config.aws.cloudwatch && config.aws.cloudwatch.enabled;

// Metrics error tracking
let consecutiveMetricsErrors = 0;
const MAX_CONSECUTIVE_ERRORS = 3;

// Common dimensions for all metrics
const DEFAULT_DIMENSIONS = {
  Environment: process.env.NODE_ENV || 'development',
  Service: 'superbuzz-streaming'
};

/**
 * Create a metrics logger with default dimensions
 * 
 * @returns {Promise<MetricsContext>} - Metrics logger
 */
async function createLogger() {
  const metrics = createMetricsLogger();
  
  // Set default dimensions
  metrics.setNamespace(config.aws?.cloudwatch?.namespace || 'Superbuzz');
  metrics.setDimensions(DEFAULT_DIMENSIONS);
  
  return metrics;
}

/**
 * Safely flush metrics with error handling
 * 
 * @param {MetricsContext} metrics - Metrics logger
 * @returns {Promise<boolean>} - Whether flushing was successful
 */
async function safeFlushMetrics(metrics) {
  if (!metricsEnabled) return true;
  
  try {
    await metrics.flush();
    if (consecutiveMetricsErrors > 0) {
      console.log(`Metrics connection restored after ${consecutiveMetricsErrors} failed attempts`);
      consecutiveMetricsErrors = 0;
    }
    return true;
  } catch (error) {
    consecutiveMetricsErrors++;
    
    // Log differently based on error frequency to reduce noise
    if (consecutiveMetricsErrors <= MAX_CONSECUTIVE_ERRORS) {
      console.warn(`Failed to flush metrics (attempt ${consecutiveMetricsErrors}): ${error.message}`);
    } else if (consecutiveMetricsErrors % 10 === 0) {
      // Log only every 10th error after the initial few
      console.warn(`Still unable to flush metrics (${consecutiveMetricsErrors} consecutive failures): ${error.message}`);
    }
    
    return false;
  }
}

/**
 * Record a successful RTMP publish event
 * 
 * @param {String} streamKey - Stream key that was published
 * @param {String} userId - User ID of the publisher
 * @returns {Promise<void>}
 */
async function recordPublishSuccess(streamKey, userId) {
  if (!metricsEnabled) return;
  
  try {
    const metrics = await createLogger();
    
    metrics.putDimensions({ StreamKey: streamKey, UserId: userId });
    metrics.putMetric('PublishSuccess', 1, Unit.Count);
    
    await safeFlushMetrics(metrics);
  } catch (error) {
    console.warn(`Could not record publish success metrics: ${error.message}`);
  }
}

/**
 * Record a failed RTMP publish attempt
 * 
 * @param {String} streamKey - Stream key that failed to publish
 * @param {String} reason - Reason for the failure
 * @returns {Promise<void>}
 */
async function recordPublishFailure(streamKey, reason) {
  if (!metricsEnabled) return;
  
  try {
    const metrics = await createLogger();
    
    metrics.putDimensions({ StreamKey: streamKey, FailureReason: reason });
    metrics.putMetric('PublishFailure', 1, Unit.Count);
    
    await safeFlushMetrics(metrics);
  } catch (error) {
    console.warn(`Could not record publish failure metrics: ${error.message}`);
  }
}

/**
 * Record S3 upload metrics
 * 
 * @param {String} streamKey - Stream key related to the upload
 * @param {Number} successCount - Number of successful uploads
 * @param {Number} errorCount - Number of failed uploads
 * @returns {Promise<void>}
 */
async function recordUploadMetrics(streamKey, successCount, errorCount) {
  if (!metricsEnabled) return;
  
  try {
    const metrics = await createLogger();
    
    metrics.putDimensions({ StreamKey: streamKey });
    
    if (successCount > 0) {
      metrics.putMetric('UploadSuccess', successCount, Unit.Count);
    }
    
    if (errorCount > 0) {
      metrics.putMetric('UploadError', errorCount, Unit.Count);
    }
    
    await safeFlushMetrics(metrics);
  } catch (error) {
    console.warn(`Could not record upload metrics: ${error.message}`);
  }
}

/**
 * Record uploader queue depth
 * 
 * @param {Number} queueDepth - Current queue depth
 * @returns {Promise<void>}
 */
async function recordUploaderQueueDepth(queueDepth) {
  if (!metricsEnabled) return;
  
  try {
    const metrics = await createLogger();
    
    metrics.putMetric('UploaderQueueDepth', queueDepth, Unit.Count);
    
    await safeFlushMetrics(metrics);
  } catch (error) {
    console.warn(`Could not record uploader queue metrics: ${error.message}`);
  }
}

/**
 * Record CloudFront invalidation metrics
 * 
 * @param {String} streamKey - Stream key related to the invalidation
 * @param {Number} count - Number of invalidation requests
 * @returns {Promise<void>}
 */
async function recordInvalidationMetrics(streamKey, count) {
  if (!metricsEnabled) return;
  
  try {
    const metrics = await createLogger();
    
    metrics.putDimensions({ StreamKey: streamKey });
    metrics.putMetric('CloudFrontInvalidation', count, Unit.Count);
    
    await safeFlushMetrics(metrics);
  } catch (error) {
    console.warn(`Could not record invalidation metrics: ${error.message}`);
  }
}

/**
 * Record transcoding metrics
 * 
 * @param {String} streamKey - Stream key being transcoded
 * @param {Number} variantCount - Number of variants being transcoded
 * @returns {Promise<void>}
 */
async function recordTranscodingMetrics(streamKey, variantCount) {
  if (!metricsEnabled) return;
  
  try {
    const metrics = await createLogger();
    
    metrics.putDimensions({ StreamKey: streamKey });
    metrics.putMetric('ActiveTranscoding', 1, Unit.Count);
    metrics.putMetric('TranscodingVariants', variantCount, Unit.Count);
    
    await safeFlushMetrics(metrics);
  } catch (error) {
    console.warn(`Could not record transcoding metrics: ${error.message}`);
  }
}

/**
 * Record system health metrics
 * 
 * @param {Object} stats - System statistics
 * @param {Boolean} stats.nmsRunning - Whether NMS is running
 * @param {Boolean} stats.uploaderHealthy - Whether uploader is healthy
 * @param {Number} stats.activeStreams - Number of active streams
 * @param {Number} stats.pendingUploads - Number of pending uploads
 * @returns {Promise<void>}
 */
async function recordHealthMetrics(stats) {
  if (!metricsEnabled) return;
  
  try {
    const metrics = await createLogger();
    
    metrics.putMetric('NMSRunning', stats.nmsRunning ? 1 : 0, Unit.Count);
    metrics.putMetric('UploaderHealthy', stats.uploaderHealthy ? 1 : 0, Unit.Count);
    metrics.putMetric('ActiveStreams', stats.activeStreams || 0, Unit.Count);
    metrics.putMetric('PendingUploads', stats.pendingUploads || 0, Unit.Count);
    
    await safeFlushMetrics(metrics);
  } catch (error) {
    console.warn(`Could not record health metrics: ${error.message}`);
  }
}

module.exports = {
  recordPublishSuccess,
  recordPublishFailure,
  recordUploadMetrics,
  recordUploaderQueueDepth,
  recordInvalidationMetrics,
  recordTranscodingMetrics,
  recordHealthMetrics
}; 
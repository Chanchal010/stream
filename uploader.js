/**
 * HLS Asset Uploader
 * Watches for new .ts and .m3u8 files in MEDIA_ROOT and uploads them to S3
 */

const chokidar = require('chokidar');
const path = require('path');
const fs = require('fs');
const { uploadToS3, getCacheControl, getS3Key } = require('./utils/s3-uploader');
const { invalidateS3Key } = require('./utils/cloudfront-invalidator');
const metrics = require('./utils/metrics');
const config = require('./config');

// Track files that are currently being processed to avoid duplicates
const processingFiles = new Set();

// Queue for playlist invalidations
const invalidationQueue = [];
let invalidationInProgress = false;

// Create the uploader
class HLSUploader {
  constructor(options = {}) {
    this.mediaRoot = options.mediaRoot || config.mediaServer.http.mediaroot;
    this.watchPattern = options.watchPattern || '**/*.+(ts|m3u8)';
    this.uploadEnabled = options.uploadEnabled !== undefined ? options.uploadEnabled : config.aws.s3.uploadEnabled;
    this.isWatching = false;
    this.watcher = null;
    this.uploadCount = 0;
    this.errorCount = 0;
    this.pendingUploads = 0;
    this.manifestsUploaded = new Set();
    
    // Metrics tracking
    this.metricsEnabled = config.aws.cloudwatch.enabled;
    this.lastMetricsTime = Date.now();
    this.metricsPeriod = config.aws.cloudwatch.metricPublishInterval * 1000;
    this.metricsSuccessCount = 0;
    this.metricsErrorCount = 0;
    this.metricsStreamKey = '';
    
    // Shutdown state
    this.isShuttingDown = false;
    
    // For testing
    this._isTesting = options.isTesting || false;
    this._processedFiles = new Set();
  }

  /**
   * Start watching for files
   */
  start() {
    if (this.isWatching) {
      console.log('Uploader is already watching for files');
      return;
    }
    
    if (!this.uploadEnabled) {
      console.log('S3 upload is disabled. Set AWS_UPLOAD_ENABLED=true to enable.');
      return;
    }
    
    console.log(`Starting HLS uploader watching ${this.mediaRoot}/${this.watchPattern}`);
    
    // Validate media root exists
    if (!fs.existsSync(this.mediaRoot)) {
      fs.mkdirSync(this.mediaRoot, { recursive: true });
      console.log(`Created media root directory: ${this.mediaRoot}`);
    }
    
    // Create watcher
    this.watcher = chokidar.watch(this.watchPattern, {
      cwd: this.mediaRoot,
      ignoreInitial: false,
      awaitWriteFinish: {
        stabilityThreshold: 1000,
        pollInterval: 100
      }
    });
    
    // Handle file add events
    this.watcher.on('add', async (filePath) => {
      await this.handleFile(filePath);
    });
    
    // Handle file change events
    this.watcher.on('change', async (filePath) => {
      await this.handleFile(filePath);
    });
    
    // Handle errors
    this.watcher.on('error', (error) => {
      console.error(`Watcher error: ${error}`);
      if (this.metricsEnabled) {
        this.metricsErrorCount++;
        this.publishMetricsIfNeeded();
      }
    });
    
    // Start metrics publishing interval if enabled
    if (this.metricsEnabled) {
      this.metricsInterval = setInterval(() => {
        this.publishMetricsIfNeeded(true);
      }, this.metricsPeriod);
    }
    
    this.isWatching = true;
    console.log('HLS uploader started');
  }
  
  /**
   * Stop watching for files
   */
  stop() {
    if (!this.isWatching || !this.watcher) {
      console.log('Uploader is not watching');
      return;
    }
    
    console.log('Stopping HLS uploader watcher...');
    this.watcher.close();
    this.watcher = null;
    this.isWatching = false;
    
    // Clear metrics interval if it exists
    if (this.metricsInterval) {
      clearInterval(this.metricsInterval);
      this.metricsInterval = null;
    }
    
    // Final metrics publish
    if (this.metricsEnabled) {
      this.publishMetricsIfNeeded(true);
    }
    
    console.log('HLS uploader watcher stopped');
  }
  
  /**
   * Stop watching for new files but continue processing existing queue
   * Used during graceful shutdown
   */
  stopWatching() {
    if (!this.isWatching || !this.watcher) {
      console.log('Uploader is not watching');
      return;
    }
    
    console.log('Stopping HLS uploader watcher (keeping queue processing)...');
    this.watcher.close();
    this.watcher = null;
    this.isWatching = false;
    this.isShuttingDown = true;
    
    console.log(`Uploader will continue processing ${this.pendingUploads} pending uploads`);
  }
  
  /**
   * Handle a new or changed file
   * 
   * @param {String} relativePath - Path relative to mediaRoot
   * @returns {Promise<boolean>} - Whether the file was handled successfully
   */
  async handleFile(relativePath) {
    // Skip non-HLS files
    if (!relativePath.endsWith('.ts') && !relativePath.endsWith('.m3u8')) {
      return false;
    }
    
    const filePath = path.join(this.mediaRoot, relativePath);
    
    // Skip already processing files
    if (processingFiles.has(filePath)) {
      return false;
    }
    
    try {
      // Mark as processing
      processingFiles.add(filePath);
      this.pendingUploads++;
      
      // Extract stream key from path for metrics
      // Expected format: live/{streamKey}/... or live/{streamKey}/{variant}/...
      if (this.metricsEnabled && !this.metricsStreamKey) {
        const pathParts = relativePath.split(path.sep);
        if (pathParts.length >= 2 && pathParts[0] === 'live') {
          this.metricsStreamKey = pathParts[1];
        }
      }
      
      // Determine S3 key
      const s3Key = getS3Key(filePath, this.mediaRoot);
      
      // Determine cache control header
      const cacheControl = getCacheControl(filePath);
      
      // Upload to S3
      console.log(`Uploading ${relativePath} to S3...`);
      await uploadToS3(filePath, s3Key, { cacheControl });
      
      // Track success
      this.uploadCount++;
      this._processedFiles.add(relativePath);
      
      // Track for metrics
      if (this.metricsEnabled) {
        this.metricsSuccessCount++;
      }
      
      // For m3u8 files, invalidate CloudFront cache
      if (relativePath.endsWith('.m3u8')) {
        this.manifestsUploaded.add(s3Key);
        await this.queueInvalidation(s3Key);
      }
      
      // Publish metrics if needed
      if (this.metricsEnabled) {
        this.publishMetricsIfNeeded();
      }
      
      // If we're in stateless mode and S3 upload succeeded, we can delete the local file
      if (config.server.stateless && !this._isTesting) {
        try {
          // For manifests, only delete if not the master playlist (we might need it for variants)
          const shouldDelete = !relativePath.endsWith('master.m3u8');
          
          if (shouldDelete) {
            fs.unlinkSync(filePath);
            console.log(`Removed temporary file ${relativePath} (stateless mode)`);
          }
        } catch (deleteError) {
          console.error(`Error deleting file ${relativePath}:`, deleteError);
        }
      }
      
      return true;
    } catch (error) {
      console.error(`Error processing ${relativePath}: ${error.message}`);
      this.errorCount++;
      
      // Track for metrics
      if (this.metricsEnabled) {
        this.metricsErrorCount++;
        this.publishMetricsIfNeeded();
      }
      
      return false;
    } finally {
      // Remove from processing set
      processingFiles.delete(filePath);
      this.pendingUploads--;
      
      // Log status periodically
      if (this.uploadCount % 10 === 0 || this.uploadCount === 1) {
        this.logStatus();
      }
    }
  }
  
  /**
   * Queue a CloudFront invalidation for a manifest file
   * 
   * @param {String} s3Key - S3 key of the manifest file
   */
  async queueInvalidation(s3Key) {
    if (!config.aws.cloudfront.enabled) {
      return;
    }
    
    // Only process m3u8 files
    if (!s3Key.endsWith('.m3u8')) {
      return;
    }
    
    // Add to queue
    invalidationQueue.push(s3Key);
    
    // Process queue if not already processing
    if (!invalidationInProgress) {
      await this.processInvalidationQueue();
    }
  }
  
  /**
   * Process the invalidation queue
   */
  async processInvalidationQueue() {
    if (invalidationQueue.length === 0 || invalidationInProgress) {
      return;
    }
    
    try {
      invalidationInProgress = true;
      
      // Get all items from the queue
      const itemsToProcess = [...invalidationQueue];
      invalidationQueue.length = 0;
      
      if (itemsToProcess.length > 0) {
        console.log(`Invalidating ${itemsToProcess.length} manifests in CloudFront...`);
        
        // Invalidate all items in a single batch
        await invalidateS3Key(itemsToProcess);
        
        // Record metrics for invalidations if enabled
        if (this.metricsEnabled && this.metricsStreamKey) {
          metrics.recordInvalidationMetrics(this.metricsStreamKey, itemsToProcess.length);
        }
      }
    } catch (error) {
      console.error(`Error processing invalidation queue: ${error.message}`);
      
      // Track for metrics
      if (this.metricsEnabled) {
        this.metricsErrorCount++;
      }
    } finally {
      invalidationInProgress = false;
      
      // If more items were added while processing, process them
      if (invalidationQueue.length > 0) {
        await this.processInvalidationQueue();
      }
    }
  }
  
  /**
   * Publish metrics if needed
   * 
   * @param {Boolean} force - Whether to force publish metrics
   */
  publishMetricsIfNeeded(force = false) {
    if (!this.metricsEnabled) {
      return;
    }
    
    const now = Date.now();
    const timeSinceLastPublish = now - this.lastMetricsTime;
    
    // Only publish if we have metrics to report and enough time has passed or forced
    if ((this.metricsSuccessCount > 0 || this.metricsErrorCount > 0) && 
        (force || timeSinceLastPublish >= this.metricsPeriod)) {
      
      if (this.metricsStreamKey) {
        metrics.recordUploadMetrics(
          this.metricsStreamKey,
          this.metricsSuccessCount,
          this.metricsErrorCount
        );
      }
      
      // Reset counters
      this.metricsSuccessCount = 0;
      this.metricsErrorCount = 0;
      this.lastMetricsTime = now;
    }
  }
  
  /**
   * Check if upload queue is drained
   * 
   * @returns {Boolean} - Whether the upload queue is empty
   */
  isQueueDrained() {
    return this.pendingUploads === 0 && invalidationQueue.length === 0 && !invalidationInProgress;
  }
  
  /**
   * Wait for the upload queue to drain
   * 
   * @param {Number} timeoutMs - Maximum time to wait in milliseconds
   * @returns {Promise<Boolean>} - Whether queue was drained successfully
   */
  async waitForQueueDrain(timeoutMs = 30000) {
    if (this.isQueueDrained()) {
      return true;
    }
    
    console.log(`Waiting for upload queue to drain (${this.pendingUploads} pending uploads)...`);
    
    return new Promise((resolve) => {
      const startTime = Date.now();
      const checkInterval = setInterval(() => {
        if (this.isQueueDrained()) {
          clearInterval(checkInterval);
          console.log('Upload queue drained successfully');
          resolve(true);
        } else if (Date.now() - startTime > timeoutMs) {
          clearInterval(checkInterval);
          console.log(`Upload queue drain timeout after ${timeoutMs}ms`);
          resolve(false);
        } else {
          console.log(`Still waiting: ${this.pendingUploads} pending uploads`);
        }
      }, 1000);
    });
  }
  
  /**
   * Log uploader status
   */
  logStatus() {
    console.log(`
Uploader Status:
- Files uploaded: ${this.uploadCount}
- Errors: ${this.errorCount}
- Pending uploads: ${this.pendingUploads}
- Manifests uploaded: ${this.manifestsUploaded.size}
    `);
  }
  
  /**
   * Get uploader statistics
   * 
   * @returns {Object} - Uploader statistics
   */
  getStats() {
    return {
      isWatching: this.isWatching,
      uploadCount: this.uploadCount,
      errorCount: this.errorCount,
      pendingUploads: this.pendingUploads,
      manifestsCount: this.manifestsUploaded.size,
      manifests: Array.from(this.manifestsUploaded),
      isShuttingDown: this.isShuttingDown,
      queueDrained: this.isQueueDrained(),
      processedFiles: Array.from(this._processedFiles)
    };
  }
  
  /**
   * Process existing files in a directory (for testing)
   * 
   * @param {String} dir - Directory to process
   * @returns {Promise<Array>} - Array of processed files
   */
  async processExistingFiles(dir) {
    const relativeDir = path.relative(this.mediaRoot, dir);
    const processedFiles = [];
    
    if (!fs.existsSync(dir)) {
      return processedFiles;
    }
    
    const files = fs.readdirSync(dir, { withFileTypes: true });
    
    for (const file of files) {
      if (file.isDirectory()) {
        const subdir = path.join(dir, file.name);
        const subdirFiles = await this.processExistingFiles(subdir);
        processedFiles.push(...subdirFiles);
      } else {
        if (file.name.endsWith('.ts') || file.name.endsWith('.m3u8')) {
          const relativePath = path.join(relativeDir, file.name).replace(/\\/g, '/');
          const success = await this.handleFile(relativePath);
          
          if (success) {
            processedFiles.push(relativePath);
          }
        }
      }
    }
    
    return processedFiles;
  }
}

// Export the uploader class
module.exports = HLSUploader;

// If running as main script, start the uploader
if (require.main === module) {
  const uploader = new HLSUploader();
  uploader.start();
  
  // Handle graceful shutdown
  process.on('SIGINT', async () => {
    console.log('Shutting down HLS uploader...');
    uploader.stopWatching();
    
    // Wait for pending uploads to complete
    await uploader.waitForQueueDrain();
    
    console.log('All uploads completed, exiting');
    process.exit(0);
  });
  
  // Handle SIGTERM (for container environments)
  process.on('SIGTERM', async () => {
    console.log('Received SIGTERM signal, shutting down HLS uploader...');
    uploader.stopWatching();
    
    // Wait for pending uploads to complete
    await uploader.waitForQueueDrain();
    
    console.log('All uploads completed, exiting due to SIGTERM');
    process.exit(0);
  });
} 
/**
 * Processing Queue Manager
 * Manages video processing jobs with concurrency limits and resource management
 */

const EventEmitter = require('events');
const config = require('../config');
const ErrorHandler = require('./error-handler');
const logger = require('./logger');

class ProcessingQueue extends EventEmitter {
    constructor(options = {}) {
        super();

        this.maxConcurrentJobs = options.maxConcurrentJobs || config.processing.maxConcurrentJobs;
        this.maxQueueSize = options.maxQueueSize || config.processing.maxQueueSize;
        this.jobTimeout = options.jobTimeout || config.processing.jobTimeout;
        
        this.queue = [];
        this.activeJobs = new Map();
        this.completedJobs = new Map();
        this.failedJobs = new Map();
        
        this.stats = {
            totalProcessed: 0,
            totalFailed: 0,
            totalQueued: 0,
            averageProcessingTime: 0
        };
        
        // Cleanup completed/failed jobs periodically
        setInterval(() => this.cleanup(), config.processing.cleanupInterval);
    }

    /**
     * Add a job to the processing queue
     * @param {Object} job - Job details
     * @returns {Promise<String>} - Job ID
     */
    async addJob(job) {
        if (this.queue.length >= this.maxQueueSize) {
            throw new Error('Processing queue is full. Please try again later.');
        }

        const jobId = this.generateJobId();
        const queuedJob = {
            id: jobId,
            ...job,
            status: 'queued',
            queuedAt: new Date(),
            priority: job.priority || 0,
            retryCount: 0,
            maxRetries: job.maxRetries || 3
        };

        // Insert job based on priority (higher priority first)
        const insertIndex = this.queue.findIndex(queuedJob => queuedJob.priority < job.priority);
        if (insertIndex === -1) {
            this.queue.push(queuedJob);
        } else {
            this.queue.splice(insertIndex, 0, queuedJob);
        }

        this.stats.totalQueued++;
        
        logger.info(`Job ${jobId} added to queue`, {
            type: 'JOB_QUEUED',
            jobId,
            jobType: job.type,
            queueSize: this.queue.length,
            priority: job.priority
        });
        this.emit('jobQueued', queuedJob);
        
        // Try to process immediately if capacity available
        this.processNext();
        
        return jobId;
    }

    /**
     * Process the next job in the queue
     */
    async processNext() {
        if (this.activeJobs.size >= this.maxConcurrentJobs || this.queue.length === 0) {
            return;
        }

        const job = this.queue.shift();
        if (!job) return;

        job.status = 'processing';
        job.startedAt = new Date();
        this.activeJobs.set(job.id, job);

        logger.logJobStart(job.id, job.type, {
            activeJobs: this.activeJobs.size,
            queueSize: this.queue.length
        });

        // Update stream status when job starts processing
        if (job.type === 'video_processing' && job.data.streamId) {
            await this.updateStreamStatusWhenStarting(job);
        }

        this.emit('jobStarted', job);

        // Set timeout for job
        const timeoutId = setTimeout(() => {
            this.handleJobTimeout(job.id);
        }, this.jobTimeout);

        try {
            // Execute the job
            const result = await this.executeJob(job);
            
            clearTimeout(timeoutId);
            await this.handleJobSuccess(job, result);
            
        } catch (error) {
            clearTimeout(timeoutId);
            await this.handleJobError(job, error);
        }

        // Process next job
        this.processNext();
    }

    /**
     * Execute a job
     * @param {Object} job - Job to execute
     * @returns {Promise<any>} - Job result
     */
    async executeJob(job) {
        switch (job.type) {
            case 'video_processing':
                return await this.processVideo(job);
            case 'video_upload':
                return await this.uploadVideo(job);
            case 'transcoding':
                return await this.transcodeVideo(job);
            default:
                throw new Error(`Unknown job type: ${job.type}`);
        }
    }

    /**
     * Process video job
     * @param {Object} job - Video processing job
     */
    async processVideo(job) {
        const VideoProcessor = require('./video-processor');
        const { streamId, videoPath, streamKey } = job.data;
        
        // Use error handler for retry mechanism
        return await ErrorHandler.executeWithRetry(
            async () => {
                // Get video duration
                const duration = await VideoProcessor.getVideoDurationFFprobe(videoPath);
                
                // Create output directory
                const path = require('path');
                const fs = require('fs');
                const mediaRoot = config.mediaServer.http.mediaroot;
                const outputDir = path.join(mediaRoot, 'recorded', streamKey);
                
                if (!fs.existsSync(outputDir)) {
                    fs.mkdirSync(outputDir, { recursive: true });
                }
                
                // Process video
                await VideoProcessor.processVideoWithFFmpeg(videoPath, outputDir, streamKey);
                
                // Upload to S3 if enabled
                if (config.aws?.s3?.uploadEnabled) {
                    await VideoProcessor.uploadToS3AfterTranscoding(streamKey, outputDir);
                }
                
                return { duration, outputDir };
            },
            {
                maxRetries: job.maxRetries,
                operationId: `video_processing_${job.id}`,
                onRetry: (error, attempt) => {
                    console.log(`Video processing retry ${attempt} for job ${job.id}:`, error.message);
                    this.emit('jobRetry', { job, error, attempt });
                }
            }
        );
    }

    /**
     * Handle job success
     * @param {Object} job - Completed job
     * @param {any} result - Job result
     */
    async handleJobSuccess(job, result) {
        const processingTime = Date.now() - job.startedAt.getTime();

        job.status = 'completed';
        job.completedAt = new Date();
        job.result = result;
        job.processingTime = processingTime;

        this.activeJobs.delete(job.id);
        this.completedJobs.set(job.id, job);

        // Update stats
        this.stats.totalProcessed++;
        this.updateAverageProcessingTime(processingTime);

        console.log(`Job ${job.id} completed in ${processingTime}ms`);

        // Update stream status in database for video processing jobs
        if (job.type === 'video_processing' && job.data.streamId) {
            await this.updateStreamStatusAfterProcessing(job, result);
        }

        this.emit('jobCompleted', job);
    }

    /**
     * Update stream status after successful video processing
     * @param {Object} job - Completed job
     * @param {Object} result - Processing result
     */
    async updateStreamStatusAfterProcessing(job, result) {
        try {
            const Stream = require('../Models/stream/stream.model');
            const PlaybackUrlGenerator = require('./playback-url-generator');
            const config = require('../config');

            const { streamId, streamKey } = job.data;
            const { duration, outputDir } = result;

            console.log(`Updating stream status for ${streamKey} after processing completion`);

            // Generate playback URLs
            let playbackUrls;
            let s3Status = 'pending';

            if (config.aws?.s3?.uploadEnabled) {
                // S3 URLs for production
                playbackUrls = PlaybackUrlGenerator.generateRecordedVideoPlaybackUrls(streamKey);
                s3Status = 'completed';
            } else {
                // Local URLs for development
                playbackUrls = PlaybackUrlGenerator.generateRecordedVideoPlaybackUrls(streamKey);
                s3Status = 'not_required';
            }

            // Update stream to ready status
            await Stream.findByIdAndUpdate(streamId, {
                processingStatus: 'ready',
                processingStage: 'completed',
                streamStatus: 'live',
                duration: duration,
                playbackUrls: playbackUrls,
                s3UploadStatus: s3Status,
                processedAt: new Date()
            });

            console.log(`✅ Stream ${streamKey} status updated to ready with playback URLs`);

        } catch (error) {
            console.error(`❌ Failed to update stream status after processing:`, error);
            // Don't throw error to avoid marking job as failed
        }
    }

    /**
     * Update stream status after job failure
     * @param {Object} job - Failed job
     * @param {Error} error - Error that caused failure
     */
    async updateStreamStatusAfterFailure(job, error) {
        try {
            const Stream = require('../Models/stream/stream.model');
            const { streamId, streamKey } = job.data;

            console.log(`Updating stream status for ${streamKey} after processing failure`);

            // Update stream to failed status
            await Stream.findByIdAndUpdate(streamId, {
                processingStatus: 'failed',
                processingStage: 'failed',
                processingError: error.message,
                processedAt: new Date()
            });

            console.log(`❌ Stream ${streamKey} status updated to failed`);

        } catch (updateError) {
            console.error(`❌ Failed to update stream status after failure:`, updateError);
        }
    }

    /**
     * Update stream status when job starts processing
     * @param {Object} job - Job that is starting
     */
    async updateStreamStatusWhenStarting(job) {
        try {
            const Stream = require('../Models/stream/stream.model');
            const { streamId, streamKey } = job.data;

            console.log(`Updating stream status for ${streamKey} to processing`);

            // Update stream to processing status
            await Stream.findByIdAndUpdate(streamId, {
                processingStatus: 'processing',
                processingStage: 'transcoding',
                s3UploadStatus: 'pending'
            });

            console.log(`🔄 Stream ${streamKey} status updated to processing`);

        } catch (error) {
            console.error(`❌ Failed to update stream status when starting:`, error);
        }
    }

    /**
     * Handle job error
     * @param {Object} job - Failed job
     * @param {Error} error - Error that occurred
     */
    async handleJobError(job, error) {
        job.retryCount++;
        
        if (job.retryCount <= job.maxRetries) {
            // Retry the job
            job.status = 'queued';
            job.lastError = error.message;
            
            // Add delay before retry
            setTimeout(() => {
                this.queue.unshift(job); // Add to front of queue for retry
                this.processNext();
            }, Math.min(1000 * Math.pow(2, job.retryCount), 30000)); // Exponential backoff, max 30s
            
            console.log(`Job ${job.id} failed, retrying (${job.retryCount}/${job.maxRetries}):`, error.message);
            this.emit('jobRetry', { job, error });
            
        } else {
            // Job failed permanently
            job.status = 'failed';
            job.failedAt = new Date();
            job.error = error.message;

            this.activeJobs.delete(job.id);
            this.failedJobs.set(job.id, job);

            this.stats.totalFailed++;

            console.error(`Job ${job.id} failed permanently:`, error);

            // Update stream status for failed video processing jobs
            if (job.type === 'video_processing' && job.data.streamId) {
                await this.updateStreamStatusAfterFailure(job, error);
            }

            this.emit('jobFailed', job);

            // Clean up resources
            if (job.data.streamId) {
                await ErrorHandler.cleanupStreamResources(job.data.streamId, {
                    uploadedFiles: job.data.uploadedFiles || [],
                    processingDirs: job.data.processingDirs || []
                });
            }
        }
    }

    /**
     * Handle job timeout
     * @param {String} jobId - Job ID that timed out
     */
    async handleJobTimeout(jobId) {
        const job = this.activeJobs.get(jobId);
        if (!job) return;
        
        const error = new Error(`Job ${jobId} timed out after ${this.jobTimeout}ms`);
        await this.handleJobError(job, error);
    }

    /**
     * Get job status
     * @param {String} jobId - Job ID
     * @returns {Object|null} - Job status or null if not found
     */
    getJobStatus(jobId) {
        // Check active jobs
        if (this.activeJobs.has(jobId)) {
            return this.activeJobs.get(jobId);
        }
        
        // Check completed jobs
        if (this.completedJobs.has(jobId)) {
            return this.completedJobs.get(jobId);
        }
        
        // Check failed jobs
        if (this.failedJobs.has(jobId)) {
            return this.failedJobs.get(jobId);
        }
        
        // Check queued jobs
        const queuedJob = this.queue.find(job => job.id === jobId);
        if (queuedJob) {
            return queuedJob;
        }
        
        return null;
    }

    /**
     * Get queue statistics
     * @returns {Object} - Queue statistics
     */
    getStats() {
        return {
            ...this.stats,
            queueSize: this.queue.length,
            activeJobs: this.activeJobs.size,
            completedJobs: this.completedJobs.size,
            failedJobs: this.failedJobs.size,
            maxConcurrentJobs: this.maxConcurrentJobs
        };
    }

    /**
     * Generate unique job ID
     * @returns {String} - Unique job ID
     */
    generateJobId() {
        return `job_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }

    /**
     * Update average processing time
     * @param {Number} processingTime - Processing time in milliseconds
     */
    updateAverageProcessingTime(processingTime) {
        if (this.stats.totalProcessed === 1) {
            this.stats.averageProcessingTime = processingTime;
        } else {
            this.stats.averageProcessingTime = 
                (this.stats.averageProcessingTime * (this.stats.totalProcessed - 1) + processingTime) / 
                this.stats.totalProcessed;
        }
    }

    /**
     * Clean up old completed and failed jobs
     */
    cleanup() {
        const maxAge = 24 * 60 * 60 * 1000; // 24 hours
        const now = Date.now();
        
        // Clean up completed jobs
        for (const [jobId, job] of this.completedJobs) {
            if (now - job.completedAt.getTime() > maxAge) {
                this.completedJobs.delete(jobId);
            }
        }
        
        // Clean up failed jobs
        for (const [jobId, job] of this.failedJobs) {
            if (now - job.failedAt.getTime() > maxAge) {
                this.failedJobs.delete(jobId);
            }
        }
    }

    /**
     * Cancel a job
     * @param {String} jobId - Job ID to cancel
     * @returns {Boolean} - Whether job was cancelled
     */
    cancelJob(jobId) {
        // Remove from queue
        const queueIndex = this.queue.findIndex(job => job.id === jobId);
        if (queueIndex !== -1) {
            this.queue.splice(queueIndex, 1);
            console.log(`Job ${jobId} cancelled from queue`);
            return true;
        }
        
        // Cannot cancel active jobs (would need process termination)
        return false;
    }
}

// Create singleton instance
const processingQueue = new ProcessingQueue();

module.exports = processingQueue;

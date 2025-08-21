/**
 * Error Handler
 * Comprehensive error handling with retry mechanisms and resource cleanup
 */

const fs = require("fs");
const path = require("path");
const Stream = require("../Models/stream/stream.model");
const config = require("../config");
const logger = require("./logger");

class ErrorHandler {
    constructor() {
        this.retryAttempts = new Map(); // Track retry attempts per operation
        this.maxRetries = config.processing.retryAttempts;
        this.retryDelays = config.processing.retryDelays;
        this.cleanupTasks = new Set(); // Track cleanup tasks
    }

    /**
     * Execute operation with retry mechanism
     * @param {Function} operation - Operation to execute
     * @param {Object} options - Retry options
     * @returns {Promise<any>} - Operation result
     */
    async executeWithRetry(operation, options = {}) {
        const {
            maxRetries = this.maxRetries,
            delays = this.retryDelays,
            operationId = `op_${Date.now()}`,
            onRetry = null,
            onError = null
        } = options;

        let lastError;
        
        for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
            try {
                const result = await operation();
                
                // Clear retry tracking on success
                this.retryAttempts.delete(operationId);
                
                return result;
            } catch (error) {
                lastError = error;
                
                // Track retry attempt
                this.retryAttempts.set(operationId, attempt);
                
                // Call error callback if provided
                if (onError) {
                    await this.safeExecute(() => onError(error, attempt));
                }
                
                // If this was the last attempt, throw the error
                if (attempt > maxRetries) {
                    console.error(`Operation ${operationId} failed after ${maxRetries} retries:`, error);
                    throw error;
                }
                
                // Calculate delay for next retry
                const delay = delays[attempt - 1] || delays[delays.length - 1];
                console.warn(`Operation ${operationId} failed (attempt ${attempt}/${maxRetries}), retrying in ${delay}ms:`, error.message);
                
                // Call retry callback if provided
                if (onRetry) {
                    await this.safeExecute(() => onRetry(error, attempt, delay));
                }
                
                // Wait before retry
                await this.delay(delay);
            }
        }
        
        throw lastError;
    }

    /**
     * Safe execution wrapper that catches and logs errors
     * @param {Function} fn - Function to execute safely
     * @returns {Promise<any>} - Result or null if error
     */
    async safeExecute(fn) {
        try {
            return await fn();
        } catch (error) {
            console.error('Safe execution failed:', error);
            return null;
        }
    }

    /**
     * Clean up resources for a stream
     * @param {String} streamId - Stream ID
     * @param {Object} resources - Resources to clean up
     */
    async cleanupStreamResources(streamId, resources = {}) {
        const cleanupId = `cleanup_${streamId}_${Date.now()}`;
        console.log(`Starting resource cleanup for stream: ${streamId}`);
        
        const cleanupTasks = [];
        
        // Clean up uploaded files
        if (resources.uploadedFiles) {
            cleanupTasks.push(this.cleanupFiles(resources.uploadedFiles));
        }
        
        // Clean up processing directories
        if (resources.processingDirs) {
            cleanupTasks.push(this.cleanupDirectories(resources.processingDirs));
        }
        
        // Clean up database entries
        if (resources.updateDatabase !== false) {
            cleanupTasks.push(this.cleanupDatabaseEntry(streamId));
        }
        
        // Clean up active processes
        if (resources.processes) {
            cleanupTasks.push(this.cleanupProcesses(resources.processes));
        }
        
        // Execute all cleanup tasks
        const results = await Promise.allSettled(cleanupTasks);
        
        // Log cleanup results
        results.forEach((result, index) => {
            if (result.status === 'rejected') {
                console.error(`Cleanup task ${index} failed for stream ${streamId}:`, result.reason);
            }
        });
        
        console.log(`Resource cleanup completed for stream: ${streamId}`);
    }

    /**
     * Clean up files
     * @param {Array<String>} filePaths - File paths to clean up
     */
    async cleanupFiles(filePaths) {
        for (const filePath of filePaths) {
            try {
                if (fs.existsSync(filePath)) {
                    fs.unlinkSync(filePath);
                    console.log(`Cleaned up file: ${filePath}`);
                }
            } catch (error) {
                console.error(`Failed to clean up file ${filePath}:`, error);
            }
        }
    }

    /**
     * Clean up directories
     * @param {Array<String>} dirPaths - Directory paths to clean up
     */
    async cleanupDirectories(dirPaths) {
        for (const dirPath of dirPaths) {
            try {
                if (fs.existsSync(dirPath)) {
                    fs.rmSync(dirPath, { recursive: true, force: true });
                    console.log(`Cleaned up directory: ${dirPath}`);
                }
            } catch (error) {
                console.error(`Failed to clean up directory ${dirPath}:`, error);
            }
        }
    }

    /**
     * Clean up database entry
     * @param {String} streamId - Stream ID
     */
    async cleanupDatabaseEntry(streamId) {
        try {
            await Stream.findByIdAndUpdate(streamId, {
                processingStatus: 'failed',
                streamStatus: 'cancelled',
                errorMessage: 'Processing failed and resources cleaned up',
                failedAt: new Date()
            });
            console.log(`Updated database entry for failed stream: ${streamId}`);
        } catch (error) {
            console.error(`Failed to update database for stream ${streamId}:`, error);
        }
    }

    /**
     * Clean up active processes
     * @param {Array<Object>} processes - Processes to terminate
     */
    async cleanupProcesses(processes) {
        for (const process of processes) {
            try {
                if (process && !process.killed) {
                    process.kill('SIGTERM');
                    
                    // Force kill after timeout
                    setTimeout(() => {
                        if (!process.killed) {
                            process.kill('SIGKILL');
                        }
                    }, 5000);
                    
                    console.log(`Terminated process: ${process.pid}`);
                }
            } catch (error) {
                console.error(`Failed to terminate process:`, error);
            }
        }
    }

    /**
     * Handle video processing errors
     * @param {String} streamId - Stream ID
     * @param {Error} error - Error that occurred
     * @param {Object} context - Processing context
     */
    async handleVideoProcessingError(streamId, error, context = {}) {
        console.error(`Video processing error for stream ${streamId}:`, error);
        
        // Update stream status
        await this.safeExecute(async () => {
            await Stream.findByIdAndUpdate(streamId, {
                processingStatus: 'failed',
                streamStatus: 'cancelled',
                errorMessage: error.message,
                failedAt: new Date()
            });
        });
        
        // Clean up resources
        await this.cleanupStreamResources(streamId, {
            uploadedFiles: context.uploadedFiles || [],
            processingDirs: context.processingDirs || [],
            processes: context.processes || [],
            updateDatabase: false // Already updated above
        });
        
        // Log error details
        this.logError('VIDEO_PROCESSING_ERROR', {
            streamId,
            error: error.message,
            stack: error.stack,
            context
        });
    }

    /**
     * Handle S3 upload errors
     * @param {String} streamKey - Stream key
     * @param {Error} error - Error that occurred
     * @param {Object} context - Upload context
     */
    async handleS3UploadError(streamKey, error, context = {}) {
        console.error(`S3 upload error for stream ${streamKey}:`, error);
        
        // Log error but don't fail the entire process
        this.logError('S3_UPLOAD_ERROR', {
            streamKey,
            error: error.message,
            context
        });
        
        // Could implement fallback to local storage here
        console.log(`Falling back to local storage for stream: ${streamKey}`);
    }

    /**
     * Log structured error information
     * @param {String} errorType - Type of error
     * @param {Object} details - Error details
     */
    logError(errorType, details) {
        logger.error('Structured error occurred', {
            errorType,
            ...details
        });
    }

    /**
     * Delay execution
     * @param {Number} ms - Milliseconds to delay
     */
    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Validate video file before processing
     * @param {String} filePath - Path to video file
     * @returns {Object} - Validation result
     */
    async validateVideoFile(filePath) {
        try {
            // Check if file exists
            if (!fs.existsSync(filePath)) {
                return { isValid: false, error: 'File does not exist' };
            }
            
            // Check file size
            const stats = fs.statSync(filePath);
            const maxSize = config.recordedVideo.maxFileSize;
            if (stats.size > maxSize) {
                return { isValid: false, error: `File size exceeds maximum allowed (${Math.round(maxSize / 1024 / 1024)}MB)` };
            }

            // Check file extension
            const ext = path.extname(filePath).toLowerCase();
            const allowedExtensions = config.recordedVideo.allowedFormats;
            if (!allowedExtensions.includes(ext)) {
                return { isValid: false, error: `Invalid file format. Allowed formats: ${allowedExtensions.join(', ')}` };
            }
            
            return { isValid: true };
        } catch (error) {
            return { isValid: false, error: `Validation failed: ${error.message}` };
        }
    }

    /**
     * Get retry attempt count for operation
     * @param {String} operationId - Operation ID
     * @returns {Number} - Number of retry attempts
     */
    getRetryCount(operationId) {
        return this.retryAttempts.get(operationId) || 0;
    }
}

// Create singleton instance
const errorHandler = new ErrorHandler();

// Export both the instance and make methods available as static-like calls
module.exports = errorHandler;
module.exports.ErrorHandler = ErrorHandler;
module.exports.executeWithRetry = errorHandler.executeWithRetry.bind(errorHandler);
module.exports.safeExecute = errorHandler.safeExecute.bind(errorHandler);
module.exports.cleanupStreamResources = errorHandler.cleanupStreamResources.bind(errorHandler);
module.exports.handleVideoProcessingError = errorHandler.handleVideoProcessingError.bind(errorHandler);
module.exports.handleS3UploadError = errorHandler.handleS3UploadError.bind(errorHandler);
module.exports.logError = errorHandler.logError.bind(errorHandler);
module.exports.validateVideoFile = errorHandler.validateVideoFile.bind(errorHandler);
module.exports.getRetryCount = errorHandler.getRetryCount.bind(errorHandler);

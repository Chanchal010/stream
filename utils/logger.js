/**
 * Comprehensive Logging System
 * Provides structured logging, metrics collection, and error tracking
 */

const fs = require('fs');
const path = require('path');
const config = require('../config');

class Logger {
    constructor() {
        this.logLevels = {
            error: 0,
            warn: 1,
            info: 2,
            debug: 3
        };
        
        this.currentLevel = this.logLevels[config.logging.level] || this.logLevels.info;
        this.enableStructuredLogging = config.logging.enableStructuredLogging;
        this.logToFile = config.logging.logToFile;
        this.logFilePath = config.logging.logFilePath;
        
        // Create log directory if logging to file
        if (this.logToFile) {
            const logDir = path.dirname(this.logFilePath);
            if (!fs.existsSync(logDir)) {
                fs.mkdirSync(logDir, { recursive: true });
            }
        }
        
        // Metrics storage
        this.metrics = {
            requests: 0,
            errors: 0,
            processingJobs: 0,
            completedJobs: 0,
            failedJobs: 0,
            averageProcessingTime: 0,
            lastReset: new Date()
        };
        
        // Error tracking
        this.errorCounts = new Map();
        this.recentErrors = [];
        this.maxRecentErrors = 100;
    }

    /**
     * Log a message with specified level
     * @param {String} level - Log level (error, warn, info, debug)
     * @param {String} message - Log message
     * @param {Object} meta - Additional metadata
     */
    log(level, message, meta = {}) {
        const levelNum = this.logLevels[level];
        if (levelNum === undefined || levelNum > this.currentLevel) {
            return; // Skip if level is not enabled
        }

        const logEntry = this.createLogEntry(level, message, meta);
        
        // Console output
        this.outputToConsole(logEntry);
        
        // File output
        if (this.logToFile) {
            this.outputToFile(logEntry);
        }
        
        // Track errors
        if (level === 'error') {
            this.trackError(logEntry);
        }
        
        // Update metrics
        this.updateMetrics(level, meta);
    }

    /**
     * Create structured log entry
     * @param {String} level - Log level
     * @param {String} message - Log message
     * @param {Object} meta - Additional metadata
     * @returns {Object} - Structured log entry
     */
    createLogEntry(level, message, meta) {
        const entry = {
            timestamp: new Date().toISOString(),
            level: level.toUpperCase(),
            message,
            ...meta
        };

        // Add process information
        if (this.enableStructuredLogging) {
            entry.process = {
                pid: process.pid,
                memory: process.memoryUsage(),
                uptime: process.uptime()
            };
        }

        return entry;
    }

    /**
     * Output log entry to console
     * @param {Object} logEntry - Log entry to output
     */
    outputToConsole(logEntry) {
        const { timestamp, level, message, ...meta } = logEntry;
        
        if (this.enableStructuredLogging) {
            console.log(JSON.stringify(logEntry));
        } else {
            const metaStr = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
            console.log(`[${timestamp}] ${level}: ${message}${metaStr}`);
        }
    }

    /**
     * Output log entry to file
     * @param {Object} logEntry - Log entry to output
     */
    outputToFile(logEntry) {
        try {
            const logLine = JSON.stringify(logEntry) + '\n';
            fs.appendFileSync(this.logFilePath, logLine);
            
            // Check file size and rotate if necessary
            this.rotateLogFileIfNeeded();
        } catch (error) {
            console.error('Failed to write to log file:', error);
        }
    }

    /**
     * Rotate log file if it exceeds maximum size
     */
    rotateLogFileIfNeeded() {
        try {
            const stats = fs.statSync(this.logFilePath);
            if (stats.size > config.logging.maxLogFileSize) {
                const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
                const rotatedPath = `${this.logFilePath}.${timestamp}`;
                
                fs.renameSync(this.logFilePath, rotatedPath);
                
                // Clean up old log files
                this.cleanupOldLogFiles();
            }
        } catch (error) {
            console.error('Failed to rotate log file:', error);
        }
    }

    /**
     * Clean up old log files
     */
    cleanupOldLogFiles() {
        try {
            const logDir = path.dirname(this.logFilePath);
            const logFileName = path.basename(this.logFilePath);
            const files = fs.readdirSync(logDir);
            
            const logFiles = files
                .filter(file => file.startsWith(logFileName) && file !== logFileName)
                .map(file => ({
                    name: file,
                    path: path.join(logDir, file),
                    stats: fs.statSync(path.join(logDir, file))
                }))
                .sort((a, b) => b.stats.mtime - a.stats.mtime);
            
            // Keep only the most recent log files
            const filesToDelete = logFiles.slice(config.logging.maxLogFiles);
            filesToDelete.forEach(file => {
                fs.unlinkSync(file.path);
            });
        } catch (error) {
            console.error('Failed to cleanup old log files:', error);
        }
    }

    /**
     * Track error for monitoring
     * @param {Object} logEntry - Error log entry
     */
    trackError(logEntry) {
        // Count errors by type
        const errorType = logEntry.errorType || 'UNKNOWN';
        this.errorCounts.set(errorType, (this.errorCounts.get(errorType) || 0) + 1);
        
        // Store recent errors
        this.recentErrors.push({
            timestamp: logEntry.timestamp,
            message: logEntry.message,
            type: errorType,
            meta: logEntry
        });
        
        // Limit recent errors array size
        if (this.recentErrors.length > this.maxRecentErrors) {
            this.recentErrors.shift();
        }
        
        this.metrics.errors++;
    }

    /**
     * Update metrics based on log entry
     * @param {String} level - Log level
     * @param {Object} meta - Log metadata
     */
    updateMetrics(level, meta) {
        if (meta.type === 'REQUEST') {
            this.metrics.requests++;
        } else if (meta.type === 'JOB_STARTED') {
            this.metrics.processingJobs++;
        } else if (meta.type === 'JOB_COMPLETED') {
            this.metrics.completedJobs++;
            if (meta.processingTime) {
                this.updateAverageProcessingTime(meta.processingTime);
            }
        } else if (meta.type === 'JOB_FAILED') {
            this.metrics.failedJobs++;
        }
    }

    /**
     * Update average processing time
     * @param {Number} processingTime - Processing time in milliseconds
     */
    updateAverageProcessingTime(processingTime) {
        if (this.metrics.completedJobs === 1) {
            this.metrics.averageProcessingTime = processingTime;
        } else {
            this.metrics.averageProcessingTime = 
                (this.metrics.averageProcessingTime * (this.metrics.completedJobs - 1) + processingTime) / 
                this.metrics.completedJobs;
        }
    }

    /**
     * Get current metrics
     * @returns {Object} - Current metrics
     */
    getMetrics() {
        return {
            ...this.metrics,
            errorRate: this.metrics.requests > 0 ? this.metrics.errors / this.metrics.requests : 0,
            uptime: process.uptime(),
            memory: process.memoryUsage(),
            errorCounts: Object.fromEntries(this.errorCounts),
            recentErrorsCount: this.recentErrors.length
        };
    }

    /**
     * Get recent errors
     * @param {Number} limit - Maximum number of errors to return
     * @returns {Array} - Recent errors
     */
    getRecentErrors(limit = 10) {
        return this.recentErrors.slice(-limit);
    }

    /**
     * Reset metrics
     */
    resetMetrics() {
        this.metrics = {
            requests: 0,
            errors: 0,
            processingJobs: 0,
            completedJobs: 0,
            failedJobs: 0,
            averageProcessingTime: 0,
            lastReset: new Date()
        };
        this.errorCounts.clear();
        this.recentErrors = [];
    }

    // Convenience methods for different log levels
    error(message, meta = {}) {
        this.log('error', message, meta);
    }

    warn(message, meta = {}) {
        this.log('warn', message, meta);
    }

    info(message, meta = {}) {
        this.log('info', message, meta);
    }

    debug(message, meta = {}) {
        this.log('debug', message, meta);
    }

    // Specialized logging methods
    logRequest(req, res, responseTime) {
        this.info('HTTP Request', {
            type: 'REQUEST',
            method: req.method,
            url: req.url,
            statusCode: res.statusCode,
            responseTime,
            userAgent: req.get('User-Agent'),
            ip: req.ip
        });
    }

    logJobStart(jobId, jobType, data = {}) {
        this.info('Job Started', {
            type: 'JOB_STARTED',
            jobId,
            jobType,
            ...data
        });
    }

    logJobComplete(jobId, jobType, processingTime, result = {}) {
        this.info('Job Completed', {
            type: 'JOB_COMPLETED',
            jobId,
            jobType,
            processingTime,
            ...result
        });
    }

    logJobFailed(jobId, jobType, error, attempt = 1) {
        this.error('Job Failed', {
            type: 'JOB_FAILED',
            errorType: 'JOB_PROCESSING_ERROR',
            jobId,
            jobType,
            error: error.message,
            stack: error.stack,
            attempt
        });
    }

    logStreamEvent(streamId, event, data = {}) {
        this.info('Stream Event', {
            type: 'STREAM_EVENT',
            streamId,
            event,
            ...data
        });
    }
}

// Create singleton instance
const logger = new Logger();

module.exports = logger;

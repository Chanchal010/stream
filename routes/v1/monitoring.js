/**
 * Monitoring Routes
 * Provides health check, metrics, and monitoring endpoints
 */

const express = require('express');
const router = express.Router();
const { verifyAdminJwt } = require('../../middlewares/auth');
const {
    healthCheck,
    metricsEndpoint,
    recentErrorsEndpoint
} = require('../../middlewares/monitoring');
const ProcessingQueue = require('../../utils/processing-queue');
const logger = require('../../utils/logger');
const streamReminderScheduler = require('../../service/stream-reminder-scheduler');

/**
 * @route GET /v1/monitoring/health
 * @desc Get system health status
 * @access Public
 */
router.get('/health', healthCheck);

/**
 * @route GET /v1/monitoring/metrics
 * @desc Get system metrics in Prometheus format
 * @access Public
 */
router.get('/metrics', metricsEndpoint);

/**
 * @route GET /v1/monitoring/errors
 * @desc Get recent errors
 * @access Private (Admin only)
 */
router.get('/errors', verifyAdminJwt, recentErrorsEndpoint);

/**
 * @route GET /v1/monitoring/queue
 * @desc Get processing queue status
 * @access Private (Admin only)
 */
router.get('/queue', verifyAdminJwt, (req, res) => {
    try {
        const stats = ProcessingQueue.getStats();
        res.json({
            success: true,
            data: stats
        });
    } catch (error) {
        logger.error('Failed to get queue stats', {
            errorType: 'QUEUE_STATS_ERROR',
            error: error.message
        });
        res.status(500).json({
            success: false,
            message: 'Failed to get queue statistics'
        });
    }
});

/**
 * @route GET /v1/monitoring/queue/:jobId
 * @desc Get specific job status
 * @access Private (Admin only)
 */
router.get('/queue/:jobId', verifyAdminJwt, (req, res) => {
    try {
        const { jobId } = req.params;
        const jobStatus = ProcessingQueue.getJobStatus(jobId);
        
        if (!jobStatus) {
            return res.status(404).json({
                success: false,
                message: 'Job not found'
            });
        }
        
        res.json({
            success: true,
            data: jobStatus
        });
    } catch (error) {
        logger.error('Failed to get job status', {
            errorType: 'JOB_STATUS_ERROR',
            jobId: req.params.jobId,
            error: error.message
        });
        res.status(500).json({
            success: false,
            message: 'Failed to get job status'
        });
    }
});

/**
 * @route POST /v1/monitoring/queue/:jobId/cancel
 * @desc Cancel a queued job
 * @access Private (Admin only)
 */
router.post('/queue/:jobId/cancel', verifyAdminJwt, (req, res) => {
    try {
        const { jobId } = req.params;
        const cancelled = ProcessingQueue.cancelJob(jobId);
        
        if (!cancelled) {
            return res.status(400).json({
                success: false,
                message: 'Job cannot be cancelled (not found or already processing)'
            });
        }
        
        logger.info('Job cancelled by admin', {
            type: 'JOB_CANCELLED',
            jobId,
            adminId: req.admin._id
        });
        
        res.json({
            success: true,
            message: 'Job cancelled successfully'
        });
    } catch (error) {
        logger.error('Failed to cancel job', {
            errorType: 'JOB_CANCEL_ERROR',
            jobId: req.params.jobId,
            error: error.message
        });
        res.status(500).json({
            success: false,
            message: 'Failed to cancel job'
        });
    }
});

/**
 * @route POST /v1/monitoring/metrics/reset
 * @desc Reset metrics counters
 * @access Private (Admin only)
 */
router.post('/metrics/reset', verifyAdminJwt, (req, res) => {
    try {
        logger.resetMetrics();
        
        logger.info('Metrics reset by admin', {
            type: 'METRICS_RESET',
            adminId: req.admin._id
        });
        
        res.json({
            success: true,
            message: 'Metrics reset successfully'
        });
    } catch (error) {
        logger.error('Failed to reset metrics', {
            errorType: 'METRICS_RESET_ERROR',
            error: error.message
        });
        res.status(500).json({
            success: false,
            message: 'Failed to reset metrics'
        });
    }
});

/**
 * @route GET /v1/monitoring/system
 * @desc Get detailed system information
 * @access Private (Admin only)
 */
router.get('/system', verifyAdminJwt, (req, res) => {
    try {
        const os = require('os');
        const fs = require('fs');
        const config = require('../../config');
        
        const systemInfo = {
            node: {
                version: process.version,
                platform: process.platform,
                arch: process.arch,
                uptime: process.uptime(),
                memory: process.memoryUsage(),
                pid: process.pid
            },
            os: {
                type: os.type(),
                platform: os.platform(),
                arch: os.arch(),
                release: os.release(),
                uptime: os.uptime(),
                loadavg: os.loadavg(),
                totalmem: os.totalmem(),
                freemem: os.freemem(),
                cpus: os.cpus().length
            },
            disk: {
                mediaRoot: config.mediaServer.http.mediaroot
            }
        };
        
        // Try to get disk usage for media directory
        try {
            const mediaStats = fs.statSync(config.mediaServer.http.mediaroot);
            systemInfo.disk.mediaRootExists = true;
            systemInfo.disk.mediaRootStats = {
                size: mediaStats.size,
                created: mediaStats.birthtime,
                modified: mediaStats.mtime
            };
        } catch (error) {
            systemInfo.disk.mediaRootExists = false;
            systemInfo.disk.error = error.message;
        }
        
        res.json({
            success: true,
            data: systemInfo
        });
    } catch (error) {
        logger.error('Failed to get system info', {
            errorType: 'SYSTEM_INFO_ERROR',
            error: error.message
        });
        res.status(500).json({
            success: false,
            message: 'Failed to get system information'
        });
    }
});

/**
 * @route GET /v1/monitoring/stream-reminders
 * @desc Get stream reminder scheduler status
 * @access Admin
 */
router.get('/stream-reminders', verifyAdminJwt, (req, res) => {
    try {
        const status = streamReminderScheduler.getStatus();
        res.json({
            success: true,
            data: {
                scheduler: status,
                timestamp: new Date().toISOString()
            }
        });
    } catch (error) {
        logger.error('Failed to get stream reminder status', {
            errorType: 'STREAM_REMINDER_STATUS_ERROR',
            error: error.message
        });
        res.status(500).json({
            success: false,
            message: 'Failed to get stream reminder scheduler status'
        });
    }
});

module.exports = router;

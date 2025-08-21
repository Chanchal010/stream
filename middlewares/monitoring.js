/**
 * Monitoring Middleware
 * Provides request logging, metrics collection, and health monitoring
 */

const logger = require('../utils/logger');
const config = require('../config');

/**
 * Request logging middleware
 */
const requestLogger = (req, res, next) => {
    const startTime = Date.now();
    
    // Log request start
    logger.debug('Request received', {
        type: 'REQUEST_START',
        method: req.method,
        url: req.url,
        ip: req.ip,
        userAgent: req.get('User-Agent')
    });
    
    // Override res.end to capture response time
    const originalEnd = res.end;
    res.end = function(...args) {
        const responseTime = Date.now() - startTime;
        
        // Log request completion
        logger.logRequest(req, res, responseTime);
        
        // Check for slow requests
        if (responseTime > 5000) { // 5 seconds
            logger.warn('Slow request detected', {
                type: 'SLOW_REQUEST',
                method: req.method,
                url: req.url,
                responseTime,
                statusCode: res.statusCode
            });
        }
        
        originalEnd.apply(this, args);
    };
    
    next();
};

/**
 * Error logging middleware
 */
const errorLogger = (err, req, res, next) => {
    logger.error('Request error', {
        type: 'REQUEST_ERROR',
        errorType: 'HTTP_ERROR',
        error: err.message,
        stack: err.stack,
        method: req.method,
        url: req.url,
        ip: req.ip,
        statusCode: err.status || 500
    });
    
    next(err);
};

/**
 * Health check endpoint
 */
const healthCheck = (req, res) => {
    const metrics = logger.getMetrics();
    const ProcessingQueue = require('../utils/processing-queue');
    const queueStats = ProcessingQueue.getStats();
    
    const health = {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        metrics,
        queue: queueStats,
        alerts: []
    };
    
    // Check alert thresholds
    const thresholds = config.monitoring.alertThresholds;
    
    // Queue size alert
    if (queueStats.queueSize > thresholds.queueSize) {
        health.alerts.push({
            type: 'HIGH_QUEUE_SIZE',
            message: `Queue size (${queueStats.queueSize}) exceeds threshold (${thresholds.queueSize})`,
            severity: 'warning'
        });
        health.status = 'warning';
    }
    
    // Error rate alert
    if (metrics.errorRate > thresholds.errorRate) {
        health.alerts.push({
            type: 'HIGH_ERROR_RATE',
            message: `Error rate (${(metrics.errorRate * 100).toFixed(2)}%) exceeds threshold (${(thresholds.errorRate * 100).toFixed(2)}%)`,
            severity: 'critical'
        });
        health.status = 'critical';
    }
    
    // Processing time alert
    if (metrics.averageProcessingTime > thresholds.processingTime) {
        health.alerts.push({
            type: 'SLOW_PROCESSING',
            message: `Average processing time (${Math.round(metrics.averageProcessingTime / 1000)}s) exceeds threshold (${Math.round(thresholds.processingTime / 1000)}s)`,
            severity: 'warning'
        });
        if (health.status === 'healthy') health.status = 'warning';
    }
    
    // Disk usage alert (simplified check)
    try {
        const fs = require('fs');
        const stats = fs.statSync(config.mediaServer.http.mediaroot);
        // This is a simplified check - in production, you'd want to check actual disk usage
        if (stats.size > 1024 * 1024 * 1024) { // 1GB threshold
            health.alerts.push({
                type: 'HIGH_DISK_USAGE',
                message: 'Media directory size is growing large',
                severity: 'info'
            });
        }
    } catch (error) {
        // Ignore disk check errors
    }
    
    // Set appropriate HTTP status based on health
    const statusCode = health.status === 'critical' ? 503 : 
                      health.status === 'warning' ? 200 : 200;
    
    res.status(statusCode).json(health);
};

/**
 * Metrics endpoint
 */
const metricsEndpoint = (req, res) => {
    const metrics = logger.getMetrics();
    const ProcessingQueue = require('../utils/processing-queue');
    const queueStats = ProcessingQueue.getStats();
    
    // Prometheus-style metrics format
    const prometheusMetrics = `
# HELP http_requests_total Total number of HTTP requests
# TYPE http_requests_total counter
http_requests_total ${metrics.requests}

# HELP http_errors_total Total number of HTTP errors
# TYPE http_errors_total counter
http_errors_total ${metrics.errors}

# HELP processing_jobs_total Total number of processing jobs started
# TYPE processing_jobs_total counter
processing_jobs_total ${metrics.processingJobs}

# HELP processing_jobs_completed_total Total number of processing jobs completed
# TYPE processing_jobs_completed_total counter
processing_jobs_completed_total ${metrics.completedJobs}

# HELP processing_jobs_failed_total Total number of processing jobs failed
# TYPE processing_jobs_failed_total counter
processing_jobs_failed_total ${metrics.failedJobs}

# HELP processing_time_average_seconds Average processing time in seconds
# TYPE processing_time_average_seconds gauge
processing_time_average_seconds ${metrics.averageProcessingTime / 1000}

# HELP queue_size Current queue size
# TYPE queue_size gauge
queue_size ${queueStats.queueSize}

# HELP active_jobs Current number of active jobs
# TYPE active_jobs gauge
active_jobs ${queueStats.activeJobs}

# HELP process_uptime_seconds Process uptime in seconds
# TYPE process_uptime_seconds gauge
process_uptime_seconds ${process.uptime()}

# HELP process_memory_usage_bytes Process memory usage in bytes
# TYPE process_memory_usage_bytes gauge
process_memory_usage_bytes{type="rss"} ${process.memoryUsage().rss}
process_memory_usage_bytes{type="heapTotal"} ${process.memoryUsage().heapTotal}
process_memory_usage_bytes{type="heapUsed"} ${process.memoryUsage().heapUsed}
process_memory_usage_bytes{type="external"} ${process.memoryUsage().external}
`.trim();

    res.set('Content-Type', 'text/plain');
    res.send(prometheusMetrics);
};

/**
 * Recent errors endpoint
 */
const recentErrorsEndpoint = (req, res) => {
    const limit = parseInt(req.query.limit) || 10;
    const errors = logger.getRecentErrors(limit);
    
    res.json({
        errors,
        total: errors.length,
        limit
    });
};

/**
 * Performance monitoring middleware
 */
const performanceMonitor = (req, res, next) => {
    // Monitor memory usage
    const memUsage = process.memoryUsage();
    if (memUsage.heapUsed > 500 * 1024 * 1024) { // 500MB
        logger.warn('High memory usage detected', {
            type: 'HIGH_MEMORY_USAGE',
            memoryUsage: memUsage
        });
    }
    
    next();
};

/**
 * Rate limiting helper
 */
const createRateLimiter = (windowMs = 15 * 60 * 1000, max = 100) => {
    const requests = new Map();
    
    return (req, res, next) => {
        const key = req.ip;
        const now = Date.now();
        const windowStart = now - windowMs;
        
        // Clean old entries
        if (requests.has(key)) {
            const userRequests = requests.get(key).filter(time => time > windowStart);
            requests.set(key, userRequests);
        } else {
            requests.set(key, []);
        }
        
        const userRequests = requests.get(key);
        
        if (userRequests.length >= max) {
            logger.warn('Rate limit exceeded', {
                type: 'RATE_LIMIT_EXCEEDED',
                ip: req.ip,
                requests: userRequests.length,
                limit: max
            });
            
            return res.status(429).json({
                error: 'Too many requests',
                retryAfter: Math.ceil(windowMs / 1000)
            });
        }
        
        userRequests.push(now);
        next();
    };
};

module.exports = {
    requestLogger,
    errorLogger,
    healthCheck,
    metricsEndpoint,
    recentErrorsEndpoint,
    performanceMonitor,
    createRateLimiter
};

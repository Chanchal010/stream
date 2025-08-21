/**
 * Health Check Controller
 * Handles health check endpoint
 */

const healthCheck = require('../utils/health-check');

/**
 * Get system health status
 * 
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
async function getHealthStatus(req, res) {
  try {
    const health = healthCheck.checkHealth();
    
    // Return minimal response for /healthz endpoint
    if (req.path === '/healthz') {
      return res.status(health.status === 'ok' ? 200 : 503).json({
        status: health.status
      });
    }
    
    // Return detailed response for /health endpoint
    return res.status(health.status === 'ok' ? 200 : 503).json(health);
  } catch (error) {
    console.error('Health check error:', error);
    return res.status(500).json({
      status: 'error',
      error: error.message
    });
  }
}

module.exports = {
  getHealthStatus
}; 
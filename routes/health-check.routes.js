/**
 * Health Check Routes
 */

const express = require('express');
const router = express.Router();
const healthCheckController = require('../controllers/health-check.controller');

// Health check routes (no authentication required)
router.get('/healthz', healthCheckController.getHealthStatus);
router.get('/health', healthCheckController.getHealthStatus);

module.exports = router; 
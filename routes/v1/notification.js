const express = require('express');
const router = express.Router();
const { verifyJwt } = require('../../middlewares/auth');
const notificationController = require('../../controllers/notification/notification.controller');

// All routes require authentication
router.use(verifyJwt);

// Send notification
router.post('/sendNotification', notificationController.sendNotificationController);

// Send notification with attachment data
router.post('/sendAttachNotification', notificationController.sendAttachNotificationController);

// Update FCM token
router.post('/updateFCMToken', notificationController.updateFCMToken);

module.exports = router; 
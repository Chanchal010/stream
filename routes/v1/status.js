const express = require('express');
const router = express.Router();
const {
    createStatus,
    getMyStatuses,
    getFollowingStatuses,
    viewStatus,
    deleteStatus,
    getStatusViews,
    getAllStatuses,
    getStatusAnalytics
} = require('../../controllers/auth/user/status.controller');
const { verifyJwt, verifyAdminJwt } = require('../../middlewares/auth');

// User routes - No file upload middleware needed
router.post('/create', verifyJwt, createStatus);
router.get('/my-statuses', verifyJwt, getMyStatuses);
router.get('/following-statuses', verifyJwt, getFollowingStatuses);
router.get('/view/:statusId', verifyJwt, viewStatus);
router.delete('/:statusId', verifyJwt, deleteStatus);
router.get('/views/:statusId', verifyJwt, getStatusViews);

// Admin routes
router.get('/admin/all', verifyAdminJwt, getAllStatuses);
router.get('/admin/analytics', verifyAdminJwt, getStatusAnalytics);

module.exports = router;

const express = require('express');
const router = express.Router();

const streamController = require('../../controllers/stream/stream.controller');
const streamMediaController = require('../../controllers/stream/stream-media.controller');
const streamTokenController = require('../../controllers/stream/stream-token.controller');
const timeAwareLiveController = require('../../controllers/stream/time-aware-live.controller');
const { verifyJwt } = require('../../middlewares/auth');

// Apply JWT verification middleware to all stream routes
router.use(verifyJwt);

// Stream metadata routes
router.post('/create', streamController.goingToStream);
router.get('/user/:userId?', streamController.getStreamsByUser);
router.get('/category/:categoryId', streamController.getStreamsByCategory);
router.get('/all', streamController.getAllStreams);
router.delete('/:streamId', streamController.deleteStream);
router.get('/search-stream-username', streamController.getStreamsByUsername)
router.put('/:streamId/toggle-delete', streamController.toggleStreamDelete);

// Stream media routes
router.get('/credentials', streamMediaController.getRtmpCredentials);
router.get('/status/:streamKey', streamMediaController.getStreamStatus);
router.get('/live', streamMediaController.getLiveStreams);
router.post('/status', streamMediaController.updateStreamStatus);
router.get('/transcoding', streamMediaController.getActiveTranscodings);

// New route for starting and stopping stream
router.post('/start/:streamId', streamController.startStream);
router.post('/stop/:streamId', streamController.stopStream);

// Stream token routes for secure RTMP publishing
router.post('/token', streamTokenController.generateStreamToken);
router.post('/token/validate', streamTokenController.validateToken);

// Time-aware live streaming routes
router.post('/time-aware/start/:streamId', timeAwareLiveController.startTimeAwareLiveStream);
router.post('/time-aware/stop/:streamId', timeAwareLiveController.stopTimeAwareLiveStream);
router.get('/time-aware/position/:streamId', timeAwareLiveController.getCurrentPosition);
router.get('/time-aware/live', timeAwareLiveController.getTimeAwareLiveStreams);
router.get('/time-aware/stats', timeAwareLiveController.getLiveStreamStats);

module.exports = router;
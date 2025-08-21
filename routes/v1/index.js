var express = require('express');
var router = express.Router();

var usersRouter = require('./user');
var streamRouter = require('./stream');
var favouriteRouter = require('./favourite');
var notificationRouter = require('./notification');
var uploadRouter = require('./upload');
var videoRouter = require('./video');
var videoPurchaseRouter = require('./video-purchase');
var recordedVideoRouter = require('./recorded-video');
var rankingRouter = require('./ranking');
// var categoryRouter = require('./category');

// New routes
var adminRouter = require('./admin');
var giftCategoryRouter = require('./gift-category');
var giftRouter = require('./gift');
var priceRouter = require('./price');
var walletRouter = require('./wallet');

const followingRouter = require('./following');
const statusRouter = require('./status');
const monitoringRouter = require('./monitoring');

// const middleware = require('../../service/middleware').middleware;

// Add new routes
router.use('/admin', adminRouter);
router.use('/gift-category', giftCategoryRouter);
router.use('/gift', giftRouter);
router.use('/price', priceRouter);
router.use('/wallet', walletRouter);

// router.use(middleware); 

router.use('/user', usersRouter);
router.use('/stream', streamRouter);
router.use('/favourite', favouriteRouter);
router.use('/notification', notificationRouter);
router.use('/upload', uploadRouter);
router.use('/video', videoRouter);
router.use('/video-purchase', videoPurchaseRouter);
router.use('/recorded-video', recordedVideoRouter);
router.use('/ranking', rankingRouter);
// router.use('/category', categoryRouter);

router.use('/following', followingRouter);
router.use('/status', statusRouter);
router.use('/monitoring', monitoringRouter);

module.exports = router;
const express = require('express');
const router = express.Router();
const giftController = require('../../controllers/gift/gift.controller');
const { verifyJwt, verifyAdminJwt } = require('../../middlewares/auth');

// Public routes
router.get('/active', giftController.getActiveGifts);
router.get('/category/:categoryId', giftController.getGiftsByCategory);
router.get('/', giftController.getAllGifts); // Make this public too

// Admin routes
router.post('/', verifyAdminJwt, giftController.createGift);
router.put('/:id', verifyAdminJwt, giftController.updateGift);
router.delete('/:id', verifyAdminJwt, giftController.deleteGift);

module.exports = router; 
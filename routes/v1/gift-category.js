const express = require('express');
const router = express.Router();
const giftCategoryController = require('../../controllers/gift/gift-category.controller');
const { verifyJwt, verifyAdminJwt } = require('../../middlewares/auth');

// Public routes
router.get('/active', giftCategoryController.getActiveGiftCategories);
router.get('/', giftCategoryController.getAllGiftCategories); // Make this public too

// Admin routes
router.post('/', verifyAdminJwt, giftCategoryController.createGiftCategory);
router.put('/:id', verifyAdminJwt, giftCategoryController.updateGiftCategory);
router.delete('/:id', verifyAdminJwt, giftCategoryController.deleteGiftCategory);

module.exports = router; 
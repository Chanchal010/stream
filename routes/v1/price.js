const express = require('express');
const router = express.Router();
const priceController = require('../../controllers/gift/price.controller');
const { verifyJwt, verifyAdminJwt } = require('../../middlewares/auth');

// Public routes
router.get('/active', priceController.getActivePrices);
router.get('/', priceController.getAllPrices); // Make this public too

// Admin routes
router.post('/', verifyAdminJwt, priceController.createPrice);
router.put('/:id', verifyAdminJwt, priceController.updatePrice);
router.delete('/:id', verifyAdminJwt, priceController.deletePrice);

module.exports = router; 
const express = require('express');
const router = express.Router();
const walletController = require('../../controllers/wallet/wallet.controller');
const { verifyJwt, verifyAdminJwt } = require('../../middlewares/auth');

// User routes - with explicit authentication
router.get('/', verifyJwt, walletController.getUserWallet);
router.get('/non-creator', verifyJwt, walletController.getNonCreatorWallet);
router.post('/purchase', verifyJwt, walletController.purchaseDiamonds);
router.post('/gift', verifyJwt, walletController.sendGift);
router.post('/purchase-video', verifyJwt, walletController.purchaseVideo);
router.get('/transactions', verifyJwt, walletController.getUserTransactions);
router.get('/creator-transactions', verifyJwt, walletController.getCreatorTransactions);
router.post('/initialize-creator-wallet', verifyJwt, walletController.initializeCreatorWallet);

// Admin routes - with explicit authentication
router.post('/adjust', verifyAdminJwt, walletController.adjustUserWallet);
router.post('/adjust-creator', verifyAdminJwt, walletController.adjustCreatorWallet);

module.exports = router; 
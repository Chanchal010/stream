const express = require('express');
const router = express.Router();
const adminController = require('../../controllers/auth/admin/admin.controller');
const diamondChargesController = require('../../controllers/admin/diamond-charges.controller');
const categoryController = require('../../controllers/category/category.controller')
const { verifyAdminJwt } = require('../../middlewares/auth');

// Public routes
router.post('/register', adminController.registerAdmin);
router.post('/login', adminController.loginAdmin);

// Protected routes
router.post('/logout', verifyAdminJwt, adminController.logoutAdmin);
router.get('/profile', verifyAdminJwt, adminController.getAdminProfile);

router.post('/create-category', verifyAdminJwt, categoryController.createCategory)
router.get('/get-all-category', verifyAdminJwt, categoryController.getAllCategories)
router.get('/get-category/:id', verifyAdminJwt, categoryController.getCategoryById)
router.put('/update-category/:id', verifyAdminJwt, categoryController.updateCategory)
router.delete('/delete-category/:id', verifyAdminJwt, categoryController.deleteCategory)

// Video management routes
router.get('/videos', verifyAdminJwt, adminController.getAllVideos);
router.post('/update-video-price', verifyAdminJwt, adminController.updateVideoPrice);

// Diamond charges management routes
router.get('/diamond-charges', verifyAdminJwt, diamondChargesController.getAllDiamondCharges);
router.get('/diamond-charges/active', verifyAdminJwt, diamondChargesController.getActiveDiamondCharges);
router.get('/diamond-charges/:serviceType', verifyAdminJwt, diamondChargesController.getDiamondChargesForService);
router.post('/diamond-charges', verifyAdminJwt, diamondChargesController.createOrUpdateDiamondCharges);
router.put('/diamond-charges/:serviceType/toggle', verifyAdminJwt, diamondChargesController.toggleDiamondChargesStatus);
router.delete('/diamond-charges/:serviceType', verifyAdminJwt, diamondChargesController.deleteDiamondCharges);

router.get('/get-all-users', adminController.getAllUsers)

module.exports = router;
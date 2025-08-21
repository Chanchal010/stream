const express = require('express');
const router = express.Router();

const favouriteController = require('../../controllers/stream/favourite.controller');
const { verifyJwt } = require('../../middlewares/auth');

// Apply JWT verification middleware to all favourite routes
router.use(verifyJwt);

// Favourite routes
router.post('/add', favouriteController.addFavourite);
router.post('/remove', favouriteController.removeFavourite);
router.post('/toggle', favouriteController.toggleFavourite);
router.get('/creator/:creatorId', favouriteController.getCreatorFavourites);
router.get('/user', favouriteController.getUserFavourites);
router.get('/check/:streamId', favouriteController.checkFavourite);
router.get('/popular', favouriteController.getMostFavoritedStreams);

// Contacts routes
router.get('/contacts', favouriteController.getUserContacts);
router.post('/contacts/add', favouriteController.addToContacts);

module.exports = router; 